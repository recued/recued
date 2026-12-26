/** D-410 part 5d, steps 3b and 3c — an order's case worked through the server's own wiring, as compose-listeners
 *  composes it (`aiAutomationPaidDocumentsInputs`): the order store's own listeners, the owner's asks, the executor every
 *  run the server starts goes through, the automation's notices, and the sweep. The dish's recipe is a stand-in that
 *  makes no document, as D-200's would with its template gone: the owner's yes runs it on the case's decision, with the
 *  dish's own settings, and the case surfaces. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_AUTOMATION_ORDER_ASK_KIND, AI_AUTOMATION_ORDER_GENERATE, aiAutomationRunDecisionOf, type RecipeDefinition,
  aiAutomationLearnKeyHash, aiAutomationOrderTemplateAtom,
} from '@recued/contracts';
import { createDish, updateDish } from '../dish-handler.js';
import type { DishGroupStore } from '../dish-group-store.js';
import type { InboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { aiAutomationAskDeps, createAskAiAutomationFinder, handlePendingAsks } from '../history-handler.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';

const PAID: RecipeDefinition = {
  recipe_id: 'd410-paid-brief',
  version: 1,
  ttl: 60,
  metadata: {
    name: 'Paid brief', description: 'Makes the brief an order paid for.', author: 'recued-core', supported_platforms: [],
    ai_automation: { version: 2, works: 'paid_documents' },
  },
  // As D-200's "Generate paid document" declares it: the order's form response, which the run is given; and a setting
  // only its dish holds, as generate's template and mode are.
  variables: { submission_id: { label: 'Accepted response id', type: 'text' }, heading: { label: 'Heading', type: 'text' } },
  prefetch_steps: [],
  steps: [{ id: 'brief', transform: 'template', template: 'no document for {{config.submission_id}}: {{config.heading}}' }],
  output: { render: [{ type: 'summary', source: 'step.brief' }], sidebar: [] },
} as RecipeDefinition;

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
  vi.unstubAllEnvs();
});

const boot = async () => {
  const f = await bootMailFactsServer([], { aiAutomation: {} });
  closers.push(f.close);
  const now = Date.now();
  f.storage.recipeStore.save(PAID, 'recued-core', 'inline');
  const { dish } = createDish(f.dishDeps, {
    recipe_id: PAID.recipe_id, publisher_id: 'recued-core', config_overlay: { heading: 'One brief' },
    ai_automation: { switched_over: true, grid: { preset: 'balanced' } },
  });
  const seller = f.app.sellerStoreRef!;
  seller.ensureOffer({ offer_id: 'brief', kind: 'document', display_name: 'One research brief', description: 'One PDF',
    pricing_kind: 'fixed', amount_minor: 12_500, currency: 'USD', checkout_url: 'https://buy.stripe.com/test_link', now });
  seller.transitionOfferState({ offer_id: 'brief', expected_state: 'draft', expected_updated_at: now, next_state: 'active', now });
  f.storage.formResponseStoreRef!.accept({
    submission_id: 'sub_1', endpoint_id: 'endpoint-1', form_definition_id: 'brief-intake',
    definition_snapshot: { form_definition_id: 'brief-intake', fields: [] }, values: { topic: 'Solar' },
    visitor: { email: 'hannah@mailbox.example' }, submitted_at: now, accepted_at: now,
  });
  const orders = f.app.sellerOrderStoreRef!;
  const block = f.execution.notificationBlock!;
  const open = async () => (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === AI_AUTOMATION_ORDER_ASK_KIND);
  /** Stripe's checkout completes, as the observer confirms it: the order store tells the automation. */
  const pay = (): string => {
    const opened = orders.openOrder({ offer_id: 'brief', origin_kind: 'reception_submission', origin_ref: 'sub_1', now });
    const key = opened.order.order_key;
    const attached = orders.attachOrderPayment({ order_key: key, expected_revision: opened.order.revision, provider: 'stripe',
      provider_session_id: 'cs_test_1', now });
    orders.confirmOrderPayment({ order_key: key, expected_revision: attached.order.revision, now,
      evidence: { provider: 'stripe', provider_session_id: 'cs_test_1', provider_payment_id: 'pi_1',
        client_reference_id: opened.correlation.client_reference_id, payment_status: 'paid', amount_total: 12_500, currency: 'USD' } });
    return key;
  };
  return { f, dish, orders, block, open, pay, service: f.automation!.service };
};

describe('D-410 part 5d, step 3b — an order\'s case through the server\'s own wiring', () => {
  it('⛔ compose-listeners and this test\'s server take the same paid-documents wiring: the test server\'s is not a copy', () => {
    const wiring = [
      '\\.\\.\\.aiAutomationPaidDocumentsInputs\\(\\{',
      'orders: app\\.sellerOrderStoreRef, offers: app\\.sellerStoreRef, responses: storage\\.formResponseStoreRef,',
      'block: execution\\.notificationBlock, executeDeps: \\(\\) => execution\\.executeDeps,',
      'manifestOf: \\(?slug\\)? => execution\\.executorConfig\\.manifests\\.get\\(slug\\) \\?\\? undefined,',
      // D-410 slice 7, part 4 — and its saved files, for a template's content.
      'collections: collection\\.collectionRegistry,',
      '\\}\\),',
    ].join('\\s*');
    const listeners = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = listeners.indexOf('composeAiAutomation({');
    expect(call).toBeGreaterThan(-1);
    expect(listeners.slice(call)).toMatch(new RegExp(wiring, 'u'));
    const helper = readFileSync(fileURLToPath(new URL('./helpers/mail-facts-live-server.ts', import.meta.url)), 'utf8');
    expect(helper.slice(helper.indexOf('composeAiAutomation({'))).toMatch(new RegExp(wiring, 'u'));
  });

  it('a paid order asks to make its document; Make it runs the dish\'s own recipe on the case\'s decision, and a run that '
    + 'made none surfaces the case in one notice, its place the automation\'s page', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const { f, dish, block, open, pay, service } = await boot();
    const notify = vi.spyOn(block, 'notify');
    const key = pay();
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [ask] = await open();
    expect(ask!.message.title).toBe('Make the document for One research brief?');
    expect(ask!.message.text).toContain('Paid: 125.00 USD');
    expect(ask!.options.map((option) => option.label)).toEqual(['Make it', 'Not this one']);
    const case_id = ask!.handler_payload.case_id as string;
    expect(service.caseOf(case_id)!.life).toMatchObject({ playbook: 'order', state: 'paid', order_key: key });
    expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'yes', via: 'ui' })).toBe('answered');
    // The dish's own recipe, run unattended under the automation, on the case's decision.
    const runs = async () => (await f.storage.auditLog!.listRecent(50)).filter((entry) => entry.recipe_id === PAID.recipe_id);
    await vi.waitFor(async () => expect(await runs()).toHaveLength(1));
    const [run] = await runs();
    expect(run).toMatchObject({ trigger_source: 'reactive', dish_id: dish.dish_id });
    // ⛔ The dish's own settings were the run's: a run started as a resume (a `run_id` given) skips them.
    expect(run!.config_snapshot).toMatchObject({ submission_id: 'sub_1', heading: 'One brief' });
    expect(run!.execution_source).toMatchObject({ ai_automation: { automation_id: dish.dish_id, case_id, incident_rank: 'routine' } });
    expect(aiAutomationRunDecisionOf(run!.execution_source)).toEqual({ action: AI_AUTOMATION_ORDER_GENERATE, order_key: key });
    // It made no document: one notice, linking the automation's page.
    const surfaced = () => notify.mock.calls.filter(([message]) => message.title === 'AI automation: an order needs you');
    await vi.waitFor(() => expect(surfaced()).toHaveLength(1));
    const [[message]] = surfaced();
    expect(message.text).toBe('The order for “One research brief” (hannah@mailbox.example) needs you: its document could not be made.');
    expect(message.link_url).toContain(`#automation/dishes/${encodeURIComponent(dish.dish_id)}`);
    expect(service.caseOf(case_id)!.life).toMatchObject({ state: 'paid', closed: false });
  });

  it('⛔ step 3c — the server starts the sweep with its automation and stops it on dispose (timing: the order work\'s own test)', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-ai-automation.ts', import.meta.url)), 'utf8');
    expect(source).toMatch(/\n {2}const stopSweeps = orderWork === undefined \? undefined : startAiAutomationOrderSweeps\(orderWork, \{ log \}\);\n/u);
    const dispose = source.slice(source.indexOf('    dispose: async () => {'));
    expect(dispose.slice(0, dispose.indexOf('\n    },\n'))).toMatch(/\n {6}stopSweeps\?\.\(\);\n/u);
  });

  it('step 3c — the sweep, as the server runs it: a paid order no case opened for gets its case and its ask, once', async () => {
    const { f, dish, open, pay, service } = await boot();
    // Paid while no automation worked its offer: no case.
    updateDish(f.dishDeps, dish.dish_id, { enabled: false });
    pay();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await open()).toEqual([]);
    updateDish(f.dishDeps, dish.dish_id, { enabled: true });
    await f.automation!.orderWork!.sweep();
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [ask] = await open();
    expect(service.caseOf(ask!.handler_payload.case_id as string)!.life).toMatchObject({ playbook: 'order', state: 'paid' });
    await f.automation!.orderWork!.sweep();
    expect(await open()).toHaveLength(1);
  });

  it('step 4a — a send\'s ask links the document it would send: the app from its record, other channels through the public '
    + 'address', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const { f, orders, block, open, pay } = await boot();
    const key = pay();
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    // The owner's own generation pins the PDF: the making ask is withdrawn, and sending it is asked about.
    const PDF = { backing: 'cas' as const, record_id: `file:${'a'.repeat(32)}`, content_sha256: createHash('sha256').update('the brief').digest('hex') };
    const now = Date.now();
    const moved = orders.transitionOrder({ order_key: key, expected_revision: orders.getOrder(key)!.revision, next_phase: 'fulfilling', now });
    orders.attachOrderArtifact({ order_key: key, expected_revision: moved.order.revision, artifact: PDF, now });
    const sends = async () => (await open()).filter((ask) => ask.handler_payload.action === 'paid_document.deliver');
    await vi.waitFor(async () => expect(await sends()).toHaveLength(1));
    const [send] = await sends();
    expect(send!.message.title).toBe('Send the document for One research brief?');
    expect(send!.message.link_url).toBe(`https://desk.example/#data/files/record/received/${encodeURIComponent(PDF.record_id)}/preview`);
    // The app's own view of it, as \`notification.pending_asks\` projects it: an order's, naming the file.
    const { asks } = await handlePendingAsks({
      listOpenAsks: () => block.listOpenAsks(),
      findAskAiAutomation: createAskAiAutomationFinder(aiAutomationAskDeps({
        getCheckpoint: (id: string) => f.execution.executeDeps.checkpointStore!.get(id),
        service: () => f.automation?.service,
        dishOf: (dish_id: string) => f.dishDeps.store.get(dish_id),
        recipeNameOf: (recipe_id: string) => f.execution.executeDeps.recipeStore.get(recipe_id)?.metadata.name,
      })),
    });
    expect(asks.find((ask) => ask.ask_id === send!.ask_id)?.ai_automation).toEqual({
      case_id: send!.handler_payload.case_id, order: true, why: [], record: { kind: 'file', record_id: PDF.record_id },
    });
  });

  /** An order paid, its document pinned as D-200's run pins it, and the ask to send it; the keys its send was decided
   *  under, as the automation's store keeps them. */
  const toItsSend = async (booted: Awaited<ReturnType<typeof boot>>) => {
    const { f, dish, orders, open, pay } = booted;
    const key = pay();
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const PDF = { backing: 'cas' as const, record_id: `file:${'a'.repeat(32)}`, content_sha256: createHash('sha256').update('the brief').digest('hex') };
    const now = Date.now();
    const moved = orders.transitionOrder({ order_key: key, expected_revision: orders.getOrder(key)!.revision, next_phase: 'fulfilling', now });
    orders.attachOrderArtifact({ order_key: key, expected_revision: moved.order.revision, artifact: PDF, now });
    const sends = async () => (await open()).filter((ask) => ask.handler_payload.action === 'paid_document.deliver');
    await vi.waitFor(async () => expect(await sends()).toHaveLength(1));
    const [send] = await sends();
    const kept = f.storage.db!.prepare('SELECT key_hash, tool_name, action_rank, incident_rank, term FROM ai_automation_learn_keys WHERE dish_id=?')
      .all(dish.dish_id) as Array<{ key_hash: string; tool_name: string; action_rank: number; incident_rank: string; term: string | null }>;
    return { send: send!, kept };
  };

  it.each(['static', 'ai'] as const)('slice 7, part 4 — a send is decided under its template\'s key, the saved file its dish names,'
    + ' read as the server reads it (%s)', async (mode) => {
    const booted = await boot();
    const { f, dish } = booted;
    // The owner's template, a saved file, named in its dish's settings as D-200's recipe reads it.
    const files = f.collection.collectionRegistry.get('file', 'received') as InboundFileCollection;
    const template = await files.ingest({
      bytes: Buffer.from('# A brief for [[response.full_name]]'), filename: 'brief-template.md', mime_type: 'text/markdown',
      origin: 'webclient_upload', source_id: 'template-1',
    });
    if (template.storage_ref.kind !== 'cas') throw new Error('the template is not kept here');
    updateDish(f.dishDeps, dish.dish_id, {
      config_overlay: { heading: 'One brief', template_file_ref: template.record_id, ...(mode === 'ai' ? { generation_mode: 'ai' } : {}) },
    });
    const { send, kept } = await toItsSend(booted);
    // Its key: this automation's send at Routine, of the template's content as the file holds it, in the mode it is made in.
    expect(kept).toEqual([{
      key_hash: aiAutomationLearnKeyHash({
        automation_id: dish.dish_id, action_rank: 4, incident_rank: 'routine', term: 'send',
        atom: aiAutomationOrderTemplateAtom({ sha256: template.storage_ref.blob_hash, mode }),
      }),
      tool_name: 'paid_document.deliver', action_rank: 4, incident_rank: 'routine', term: 'send',
    }]);
    // Stripe named this test's payer no email, so the send asks every time for that, and that ask teaches nothing.
    expect(send.message.text).toContain('Asks every time: Stripe named no email for the payer');
  });

  it('the ask to send names its document by the saved file the order pins: its name and size, beside its SHA-256', async () => {
    const { f, orders, open, pay } = await boot();
    const files = f.collection.collectionRegistry.get('file', 'received') as InboundFileCollection;
    const pdf = await files.ingest({
      bytes: Buffer.from('%PDF-1.7 a brief for Hannah'), filename: 'brief-hannah.pdf', mime_type: 'application/pdf',
      origin: 'webclient_upload', source_id: 'brief-hannah',
    });
    if (pdf.storage_ref.kind !== 'cas') throw new Error('the document is not kept here');
    const key = pay();
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const now = Date.now();
    const moved = orders.transitionOrder({ order_key: key, expected_revision: orders.getOrder(key)!.revision, next_phase: 'fulfilling', now });
    orders.attachOrderArtifact({ order_key: key, expected_revision: moved.order.revision, now,
      artifact: { backing: 'cas', record_id: pdf.record_id, content_sha256: pdf.storage_ref.blob_hash } });
    const sends = async () => (await open()).filter((ask) => ask.handler_payload.action === 'paid_document.deliver');
    await vi.waitFor(async () => expect(await sends()).toHaveLength(1));
    const [send] = await sends();
    expect(send!.message.text).toContain(`Document: brief-hannah.pdf · 1 KB · SHA-256 ${pdf.storage_ref.blob_hash}`);
  });

  it('slice 7, part 4 — a dish naming no template decides its send under no key: nothing to learn it by', async () => {
    const booted = await boot();
    const { kept, send } = await toItsSend(booted);
    expect(kept).toEqual([]);
    expect(send.message.text).not.toContain('Learning:');
  });

  it('step 4d — its What it does, through the server\'s own wiring: the orders it works, its document\'s mode as a run of'
    + ' its dish reads it, and whom it shares its orders with', async () => {
    const { f, dish, service } = await boot();
    const said = async (section: string): Promise<Record<string, string>> => {
      const what = await service.whatItDoes(dish.dish_id);
      return Object.fromEntries((what?.sections.find((each) => each.key === section)?.lines ?? []).map((line) => [line.key, line.text]));
    };
    // Every offer no other automation names; nothing sets a mode (the stand-in declares none), so it is a template filled in.
    expect((await said('reads')).source).toBe('It works each order paid for an offer no other automation names, as a case.');
    expect((await said('reads')).document).toContain('filled in with the form\'s answers: no AI reads them');
    expect((await said('on_its_own')).rehearsal).toContain('it is in rehearsal');
    // Slice 7, part 4 — the templates its approvals have taught it, as its store counts its live rules.
    expect((await said('on_its_own')).learned).toBe('It has learned no template yet.');
    // Slice 10, part 4 — its Auto switched on from its review, as the app does: its grid's Routine cell for creating
    // decides, which on Balanced makes each document without asking.
    const review = await service.autoReview(dish.dish_id);
    expect(await service.switchAutoOn({ automation_id: dish.dish_id, review_digest: review!.review_digest }))
      .toMatchObject({ on_at: expect.any(Number) });
    expect((await said('on_its_own')).auto).toBe('Auto is on: it makes each paid order\'s document without asking you, as its'
      + ' grid lets a Routine case create inside Recued.');
    // Its group's settings make it AI, as they would a run of its dish; its own setting wins over its group's.
    // The composition's own group store, which a run reads; its execute deps type it by the read alone.
    const groups = f.execution.executeDeps.dishGroupStore as DishGroupStore;
    groups.set({ group_id: 'dgrp_docs', name: 'Documents', config_overlay: { generation_mode: 'ai' }, created_at: Date.now() });
    updateDish({ ...f.dishDeps, groupStore: groups }, dish.dish_id, { group_id: 'dgrp_docs' });
    expect((await said('reads')).document).toContain('with a draft its AI writes from the form\'s answers');
    updateDish(f.dishDeps, dish.dish_id, { config_overlay: { heading: 'One brief', generation_mode: 'static' } });
    expect((await said('reads')).document).toContain('no AI reads them');
    // A second automation switched over, naming no offer either: each would have the same orders, so neither works them.
    const { dish: second } = createDish(f.dishDeps, {
      recipe_id: PAID.recipe_id, publisher_id: 'recued-core', name: 'Second desk',
      ai_automation: { switched_over: true, grid: { preset: 'balanced' } },
    });
    expect((await said('others'))[`automation:${second.dish_id}`]).toBe('“Second desk” works the same orders: while both are'
      + ' switched over, neither works them.');
    expect((await said('missing')).shared).toContain('It shares its orders with “Second desk”');
    // Naming its offer, it alone works it, by the name the seller gives it.
    updateDish(f.dishDeps, dish.dish_id, {
      ai_automation: { switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id: 'brief' } },
    });
    expect((await said('reads')).source).toBe('It works each order paid for “One research brief” as a case.');
    expect(Object.keys(await said('others'))).toEqual(['delivery']);
    // Nothing shared now; this server has no messenger, which its asks' channels say. D-410 ruling 33 — nor Stripe for
    // Sellers, so Stripe's disputes are not read (`d-410-ruling-33-stripe-disputes-composed.test.ts` installs it).
    expect(Object.keys(await said('missing'))).toEqual(['disputes', 'messenger']);
    expect((await said('missing')).disputes).toBe('Stripe\'s disputes are not read: Stripe for Sellers is not installed here.'
      + ' Install it from Packs.');
    // The offer as the seller has it now: paused, not a document offer, or gone.
    const seller = f.app.sellerStoreRef!;
    const at = seller.getOffer('brief')!;
    seller.transitionOfferState({ offer_id: 'brief', expected_state: 'active', expected_updated_at: at.updated_at,
      next_state: 'paused', now: at.updated_at + 1 });
    expect((await said('missing')).offer).toBe('“One research brief” is paused, so no one can buy it now, and no new order of'
      + ' it comes.');
    seller.ensureOffer({ offer_id: 'call', kind: 'service', display_name: 'A call', description: 'Half an hour',
      pricing_kind: 'fixed', amount_minor: 5_000, currency: 'USD', checkout_url: 'https://buy.stripe.com/test_call', now: Date.now() });
    const named = (offer_id: string) => updateDish(f.dishDeps, dish.dish_id, {
      ai_automation: { switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id } },
    });
    named('call');
    expect((await said('missing')).source).toBe('“A call” is not a document offer, so no order of it reaches it. Name another'
      + ' in its settings.');
    named('gone');
    expect((await said('missing')).source).toBe('The offer it names is no longer one of yours, so no order reaches it. Name'
      + ' another in its settings.');
    // Its dish switched off, no order reaches it.
    updateDish(f.dishDeps, dish.dish_id, { enabled: false });
    expect((await said('missing')).source).toBe('It is switched off, so no paid order reaches it.');
  });

  it('step 4d — a mode its dish and group leave unset is its recipe\'s, as a run of its dish reads it', async () => {
    const { f, dish, service } = await boot();
    const mode = async (): Promise<string | undefined> => (await service.whatItDoes(dish.dish_id))?.sections
      .find((section) => section.key === 'reads')?.lines.find((line) => line.key === 'document')?.text;
    expect(await mode()).toContain('no AI reads them');
    f.storage.recipeStore.save({
      ...PAID,
      variables: { ...PAID.variables, generation_mode: { label: 'Generation mode', type: 'enum', options: ['static', 'ai'], default: 'ai' } },
    } as RecipeDefinition, 'recued-core', 'inline');
    expect(await mode()).toContain('with a draft its AI writes');
  });

  it('a refund while its making is asked about closes the case and withdraws the ask everywhere, saying why', async () => {
    const { f, orders, block, open, pay, service } = await boot();
    const cancel = vi.spyOn(block, 'cancelAsk');
    const key = pay();
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [ask] = await open();
    const case_id = ask!.handler_payload.case_id as string;
    orders.confirmOrderRefund({ order_key: key, expected_revision: orders.getOrder(key)!.revision, now: Date.now(),
      evidence: { provider: 'stripe', provider_payment_id: 'pi_1', refund_status: 'succeeded', amount_refunded: 12_500, currency: 'USD',
        provider_refund_id: 're_1' } } as never);
    await vi.waitFor(async () => expect(await open()).toEqual([]));
    expect(cancel).toHaveBeenCalledWith(ask!.ask_id, { note: 'Withdrawn: its payment was refunded. Answering it does nothing now.' });
    expect(service.caseOf(case_id)!.life).toMatchObject({ state: 'refunded', closed: true });
    expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'yes', via: 'ui' })).not.toBe('answered');
    expect((await f.storage.auditLog!.listRecent(50)).filter((entry) => entry.recipe_id === PAID.recipe_id)).toEqual([]);
  });
});
