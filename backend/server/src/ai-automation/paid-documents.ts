/** D-410 part 5d, step 2 — paid documents as an AI automation (§7.6; the owner's ruling, 2026-12-08: "Generate's
 *  dish"): an order's case, opened as D-200's observer confirms its payment. Not by a mail thread: the payment, verified
 *  with Stripe by D-200's own step, opens it, on every path the order store confirms a payment by (its `onPaid`).
 *
 *  Which automation works it: a document offer's order goes to the switched-over paid-documents automation that names
 *  its offer, else to the one that names none, if exactly one does. Two with an equal claim leave it to the owner's own
 *  runs, as today, rather than guess. Its customer is the email the form gave, which D-200 sends the document to; the
 *  payer's email is read from Stripe here, on the server's own read of the order's session, so the case holds
 *  evidence no recipe passed it (§7.6: "the payer as Stripe names them"). */
import {
  AI_AUTOMATION_ORDER_ASK_KIND, AI_AUTOMATION_ORDER_ASK_OPTIONS, AI_AUTOMATION_ORDER_GENERATE,
  aiAutomationAskRows, aiAutomationOrderAskMessage, aiAutomationOrderGenerationCall, aiAutomationOrderKeyOf,
  aiAutomationOrderNotice, aiAutomationOrderWithdrawnNote, aiAutomationTurnSource, AI_AUTOMATION_ORDER_DELIVER,
  aiAutomationOrderCaseKey, aiAutomationOrderDeliveryCall, aiAutomationOrderDeliveryReconciliationId, aiAutomationOrderRecipient,
  type AiAutomationOrderAskPayload,
  gridAdmission, paidDocumentAutomationFor, parseAiAutomationOrderAskPayload, type AiAutomationCaseEvent, type AiAutomationOrderAction,
  type PaidDocumentAutomation,
  type AiAutomationOrderFacts, type AiAutomationRunDecision, type AiAutomationWorks, type DishAiAutomation, type ExecutionSource,
  type OrderCaseLife, type SellerOrder,
  // D-410 slice 7, part 4 — a document's send, learned per template (§7.6).
  aiAutomationLearnKeyHash, aiAutomationOf, aiAutomationOrderTemplateAtom, type ActionRank, type AiAutomationTemplateAtom,
  type GridLearning, type OpTermId,
  // D-410 slice 11 — a placeholder left in a document's AI draft, as in a reply.
  AI_AUTOMATION_ORDER_DRAFT_PLACEHOLDERS_KEPT, aiAutomationPlaceholdersIn,
  // D-410 ruling 33 — a dispute raises its order's case.
  raisedIncidentRank,
} from '@recued/contracts';
import { planApproval } from '@recued/gateway';
import type { OpProofRpcDeps } from '../op-proof-rpc.js';
import type { ExecuteRequest, ExecuteResponse, InternalExecuteOverrides } from '../types.js';
import type { AiAutomationCase, AiAutomationStore } from './ai-automation-store.js';
import { approvalCellAllows } from './approval-cell.js';
import { caseLookupConnection, type CaseLookupDeps } from './case-lookup.js';

/** A switched-over paid-documents automation, as routing reads it: its dish, and the offer it names, if any. */
// D-410 part 5d, step 4c — which automation works an order is the contracts' (`paidDocumentAutomationFor`), which the
// app's settings read too; kept importable from here.
export { paidDocumentAutomationFor, paidDocumentAutomationsOf, type PaidDocumentAutomation, type PaidDocumentRoute } from '@recued/contracts';

/** Why an order's payment opened no case. */
export const PAID_DOCUMENT_NOT_HANDLED = [
  'not_paid', 'not_a_document', 'not_from_a_form', 'no_automation', 'several_automations', 'no_email',
] as const;
export type PaidDocumentNotHandled = typeof PAID_DOCUMENT_NOT_HANDLED[number];


export type PaidDocumentOutcome =
  | { readonly outcome: 'opened' | 'already_open'; readonly case_id: string; readonly dish_id: string }
  | { readonly outcome: 'not_handled'; readonly reason: PaidDocumentNotHandled };

export interface PaidDocumentsDeps {
  readonly store: Pick<AiAutomationStore, 'openOrderCase'>;
  /** The switched-over paid-documents automations, as their dishes hold them now. */
  readonly automations: () => readonly PaidDocumentAutomation[];
  /** The offer an order sells: what kind (only a document's order is a paid document) and its name. */
  readonly offerOf: (offer_id: string) => { readonly kind: string; readonly display_name: string } | null;
  /** The email the form gave, on the accepted response the order was made from (D-199). */
  readonly formEmailOf: (submission_id: string) => string | undefined;
  /** The payer's email as Stripe names it on the order's Checkout Session; undefined when none can be read. */
  readonly payerEmailOf?: (order: SellerOrder) => Promise<string | undefined>;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

export interface AiAutomationPaidDocuments {
  /** An order the store just confirmed paid: its case, opened for the automation that works it, or why none was. */
  readonly orderPaid: (order: SellerOrder) => Promise<PaidDocumentOutcome>;
}

export const createAiAutomationPaidDocuments = (deps: PaidDocumentsDeps): AiAutomationPaidDocuments => {
  const notHandled = (reason: PaidDocumentNotHandled): PaidDocumentOutcome => ({ outcome: 'not_handled', reason });
  return {
    async orderPaid(order) {
      if (order.phase !== 'paid') return notHandled('not_paid');
      const offer = deps.offerOf(order.offer_id);
      if (offer?.kind !== 'document') return notHandled('not_a_document');
      // D-200's orders are made from a form's accepted response: its customer and their email are the form's.
      if (order.origin_kind !== 'reception_submission') return notHandled('not_from_a_form');
      const route = paidDocumentAutomationFor(order.offer_id, deps.automations());
      if ('none' in route) return notHandled(route.none);
      const form_email = deps.formEmailOf(order.origin_ref);
      if (form_email === undefined) return notHandled('no_email');
      let payer_email: string | undefined;
      try {
        payer_email = await deps.payerEmailOf?.(order);
      } catch (error) {
        // An unread payer is none: its document asks, saying Stripe named none (§7.6).
        deps.log?.('ai automation: the payer of a paid order could not be read', {
          order_key: order.order_key, error: error instanceof Error ? error.name : 'error',
        });
      }
      const facts: AiAutomationOrderFacts = {
        order_key: order.order_key, submission_id: order.origin_ref, form_email,
        ...(payer_email !== undefined ? { payer_email } : {}),
        product_name: offer.display_name,
        ...(order.amount_minor !== null ? { amount_minor: order.amount_minor } : {}),
        ...(order.currency !== null ? { currency: order.currency } : {}),
      };
      const opened = await deps.store.openOrderCase({ dish_id: route.dish_id, sender: form_email, order: facts });
      deps.log?.('ai automation: a paid order\'s case', {
        order_key: order.order_key, case_id: opened.case.case_id, opened: opened.opened,
      });
      return { outcome: opened.opened ? 'opened' : 'already_open', case_id: opened.case.case_id, dish_id: opened.case.dish_id };
    },
  };
};

/** Who reads the payer: the owner's own server, reading its own order's session at Stripe. */
export const AI_AUTOMATION_PAYER_READ_SOURCE: ExecutionSource = {
  channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'ai-automation-paid-documents',
};
const STRIPE_CATALOG = 'seller-stripe';
const SESSION_READ = 'checkout.session.read';

export interface PaidDocumentPayerReadDeps extends Pick<CaseLookupDeps, 'manifestOf' | 'contractScan' | 'enrolled'> {
  readonly readRecord: NonNullable<OpProofRpcDeps['readRecord']>;
}

/** The payer's email on the order's own Checkout Session (`customer_details.email`), read as D-200's observer reads it,
 *  through Stripe's pack on the connection D-320's rule gives a run that names none, past the catalog gate and its
 *  audit. Undefined: no Stripe pack, no single connection, no session, or none named. */
export const createPaidDocumentPayerRead = (deps: PaidDocumentPayerReadDeps) => async (
  order: SellerOrder,
): Promise<string | undefined> => {
  if (order.provider !== 'stripe' || order.provider_session_id === null) return undefined;
  if (deps.manifestOf(STRIPE_CATALOG)?.operations?.[SESSION_READ] === undefined) return undefined;
  const connection = caseLookupConnection(deps, STRIPE_CATALOG);
  if (connection === undefined) return undefined;
  const result = await deps.readRecord({
    ingredient_id: STRIPE_CATALOG, operation_key: SESSION_READ, connection,
    args: { checkout_session_id: order.provider_session_id }, source: AI_AUTOMATION_PAYER_READ_SOURCE,
  });
  const session = result !== null && typeof result === 'object' ? result as Record<string, unknown> : undefined;
  // The session itself, or wrapped as the pack's result: the observer reads `result.id`, so either shape is read.
  const body = session !== undefined && typeof session.result === 'object' && session.result !== null
    ? session.result as Record<string, unknown> : session;
  if (body?.id !== order.provider_session_id) return undefined;
  const details = body.customer_details;
  const email = details !== null && typeof details === 'object' ? (details as Record<string, unknown>).email : undefined;
  return typeof email === 'string' && email.trim() !== '' ? email.trim() : undefined;
};

// ────────────────────────────────────────────────────────────────
// D-410 ruling 33 — Stripe's disputes, read by the paid orders' sweep
// ────────────────────────────────────────────────────────────────

const DISPUTE_LIST = 'dispute.list';

/** How long after its payment an order's case is told of a dispute of it: Stripe's longest window for one, 120 days. */
export const AI_AUTOMATION_ORDER_DISPUTE_DAYS = 120;
/** Each read of the disputes starts this far before where the last stopped, so one Stripe created as it read is not
 *  missed; one read twice is told once (its case keeps its id). */
export const AI_AUTOMATION_ORDER_DISPUTE_OVERLAP_MS = 10 * 60_000;

/** A Stripe dispute as the sweep reads it: its id, the payment it disputes (a payment intent), when it was created, and
 *  when its evidence is due, where Stripe says. */
export interface StripeDispute {
  readonly dispute_id: string;
  readonly payment_id: string;
  readonly created_at: number;
  readonly due_at?: number;
}

/** A Stripe time (Unix seconds, a number or, as the pack keeps one too large, its text) in milliseconds. */
const stripeTime = (value: unknown): number | undefined => {
  const seconds = typeof value === 'number' ? value : typeof value === 'string' && /^[0-9]{1,12}$/u.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : undefined;
};

/** One Stripe Dispute object, as the sweep reads it; null when it is not one, or names no payment intent. */
export const stripeDisputeOf = (raw: unknown): StripeDispute | null => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const dispute = raw as Record<string, unknown>;
  if (typeof dispute.id !== 'string' || !/^du_[A-Za-z0-9_]{1,250}$/u.test(dispute.id)) return null;
  const intent = dispute.payment_intent;
  const payment_id = typeof intent === 'string' ? intent
    : intent !== null && typeof intent === 'object' && typeof (intent as Record<string, unknown>).id === 'string'
      ? (intent as Record<string, unknown>).id as string : undefined;
  const created_at = stripeTime(dispute.created);
  if (payment_id === undefined || !/^pi_[A-Za-z0-9_]{1,250}$/u.test(payment_id) || created_at === undefined) return null;
  const details = dispute.evidence_details;
  const due_at = details !== null && typeof details === 'object' ? stripeTime((details as Record<string, unknown>).due_by) : undefined;
  return { dispute_id: dispute.id, payment_id, created_at, ...(due_at !== undefined ? { due_at } : {}) };
};

/** Stripe's disputes as the paid orders' sweep reads them. */
export interface StripeDisputeReads {
  /** Whether they can be read here: Stripe for Sellers is installed (`not_installed`), in a version that declares the read
   *  (`outdated`), and one Stripe connection serves it (D-320's rule for a run that names none; `no_connection`). */
  readonly state: () => 'read' | 'not_installed' | 'outdated' | 'no_connection';
  /** The connection they are read on; undefined while they cannot be read. */
  readonly connection: () => string | undefined;
  /** Its disputes created after `after` (milliseconds), every page; each one not a dispute of a payment, left out. */
  readonly since: (connection: string, after: number) => Promise<readonly StripeDispute[]>;
}

/** Stripe's disputes read through its pack, on the connection D-320's rule gives a run that names none, past the
 *  catalog gate and its audit, as the payer is read. */
export const createStripeDisputeReads = (deps: PaidDocumentPayerReadDeps): StripeDisputeReads => {
  const installed = (): boolean => deps.manifestOf(STRIPE_CATALOG)?.operations?.[DISPUTE_LIST] !== undefined;
  const connection = (): string | undefined => (installed() ? caseLookupConnection(deps, STRIPE_CATALOG) : undefined);
  return {
    state: () => (deps.manifestOf(STRIPE_CATALOG) === undefined ? 'not_installed' : !installed() ? 'outdated'
      : connection() === undefined ? 'no_connection' : 'read'),
    connection,
    since: async (on, after) => {
      const answer = await deps.readRecord({
        ingredient_id: STRIPE_CATALOG, operation_key: DISPUTE_LIST, connection: on,
        args: { 'query.created[gt]': String(Math.floor(after / 1000)) }, source: AI_AUTOMATION_PAYER_READ_SOURCE,
      });
      // The executor's envelope (`{ status, headers, result }`) or the body; the list, or Stripe's page holding it.
      const outer = answer !== null && typeof answer === 'object' && 'result' in (answer as Record<string, unknown>)
        ? (answer as Record<string, unknown>).result : answer;
      const list = Array.isArray(outer) ? outer
        : outer !== null && typeof outer === 'object' && Array.isArray((outer as Record<string, unknown>).data)
          ? (outer as Record<string, unknown>).data as unknown[] : null;
      if (list === null) throw new Error('Stripe\'s answer is not a list of disputes');
      return list.map(stripeDisputeOf).filter((one): one is StripeDispute => one !== null);
    },
  };
};

/** A day as the owner's calendar names it ("2026-12-20"), in their zone; the server's own when theirs cannot be read. */
const ownerDay = (at: number, time_zone: string | undefined): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: time_zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
};

// ────────────────────────────────────────────────────────────────
// D-410 part 5d, step 3b — an order's case at work
// ────────────────────────────────────────────────────────────────

/** A paid-documents automation's dish, as its work reads it. */
export interface PaidDocumentDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly enabled?: boolean;
  readonly ai_automation?: DishAiAutomation;
}

export interface OrderWorkDeps {
  readonly store: Pick<AiAutomationStore,
    'caseById' | 'caseByThread' | 'details' | 'step' | 'logAction' | 'settleAction' | 'waitingAsks' | 'noteAsk' | 'actionsOfCase'
    | 'openOrderCases'
    // D-410 slice 7, part 4 — a document's send, learned per template.
    | 'noteLearnKeys' | 'learningOf' | 'teach' | 'resetLearning'
    // D-410 ruling 33 — a dispute raises its case, and how far Stripe's disputes were read.
    | 'setRank' | 'orderDisputeReadsOf' | 'noteOrderDisputeReads'>;
  /** D-410 slice 7, part 4 — the template the dish makes its documents from now, as a run of it reads its settings: its
   *  content's SHA-256, its mode and its file's name. Null when it names none or its file cannot be read, and so absent:
   *  its send is learned as nothing, and asks every time. */
  readonly templateOf?: (dish_id: string) => AiAutomationTemplateAtom | null;
  /** The document an order pins, by its saved file's record: its name and size, which its send's ask names beside its
   *  SHA-256. Null when it is not kept here, and so absent: the ask names it "The PDF". */
  readonly documentOf?: (record_id: string) => { readonly name: string; readonly bytes: number } | null;
  readonly dishById: (dish_id: string) => PaidDocumentDish | undefined;
  readonly readOrder: (order_key: string) => SellerOrder | null;
  /** An ask to the owner (`NotificationBlock.ask`), answered by the handler wired at every boot. */
  readonly ask: (
    message: { readonly title: string; readonly text: string },
    options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
    meta: { readonly kind: string; readonly payload: Record<string, unknown> },
  ) => Promise<{ readonly ask_id: string }>;
  /** An ask closed before the owner answered it, saying why (`NotificationBlock.cancelAsk`). */
  readonly cancelAsk?: (ask_id: string, options: { readonly note: string }) => Promise<unknown>;
  /** One notice to the owner about a case that surfaced, kept and sent as every automation notice is, its place the
   *  automation's own page (`sendAiAutomationNotice`). */
  readonly notice?: (notice: {
    readonly dish_id: string; readonly case_id: string; readonly message: { readonly title: string; readonly text: string };
  }) => Promise<void>;
  /** A recipe run, as the server starts any (`handleExecute`). ⛔ Never given a `run_id`: one marks a RESUME, which
   *  skips the dish's settings (`isResume`), so the automation's template and mode would not be the run's. */
  readonly runRecipe: (request: ExecuteRequest, internal: InternalExecuteOverrides) => Promise<ExecuteResponse>;
  /** The pause holding the automation, in words: Pause AI or its own. */
  readonly paused?: (automation_id: string) => string | undefined;
  /** Whether the automation's Auto is on now (slice 10, part 4), as the server reads it from its dish when a document is
   *  decided. A source made from the dish's settings says so already (`aiAutomationTurnSource`). Absent: as those
   *  settings say. */
  readonly autoOn?: (automation_id: string) => boolean;
  /** Step 3c — the sweep's reads: each paid order not yet begun (a page at a time), and its case opened as its payment
   *  opens one (`orderPaid`), where an automation works it. */
  readonly paidOrders?: (page: { readonly limit: number; readonly offset: number }) => readonly SellerOrder[];
  readonly openCase?: (order: SellerOrder) => Promise<unknown>;
  /** D-410 ruling 33 — Stripe's disputes, read by the sweep, and the order a Stripe payment paid. Absent: none is read. */
  readonly disputes?: StripeDisputeReads;
  readonly orderOfPayment?: (payment_id: string) => SellerOrder | null;
  /** The owner's IANA zone, for the day a dispute's response is due. */
  readonly ownerTimeZone?: () => string | undefined;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

export interface AiAutomationOrderWork {
  /** The case's next step, from where its order stands: following it, then deciding what it lacks. */
  readonly work: (case_id: string) => Promise<void>;
  /** An order changed: its case follows it, then takes its next step. */
  readonly orderChanged: (order: SellerOrder) => Promise<void>;
  /** The owner's answer to an order's ask. */
  readonly answer: (payload: Record<string, unknown>, option: string) => Promise<void>;
  /** Step 3c — every paid order not yet begun gets its case, and every open case its next step: what a server stopped
   *  between a payment and its case, or a pause that ended, left behind. */
  readonly sweep: () => Promise<void>;
}

/** D-200's own "Approve and deliver": its main dish holds the delivery copy (the sender, the subject, the body). */
export const AI_AUTOMATION_PAID_DOCUMENT_DELIVERY_RECIPE = 'approve-deliver-paid-document';

/** D-410 slice 11 — D-200's AI draft, by its step in `generate-paid-document`: the only text of the document its AI
 *  writes, which the template's `[[ai.draft]]` takes. The run hands it over as it ends (`step_results`). */
export const AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP = 'ai_draft';

/** D-410 slice 11 — what a generation's run says of its AI's draft: the placeholders it still holds for someone to fill
 *  in, none when its dish wrote no draft (the step skipped), or nothing when the run never reached the step or its draft
 *  is no text: that draft is unchecked, and its document's send asks every time. */
export const paidDocumentDraftRead = (
  steps: ReadonlyArray<{ readonly id: string; readonly skipped: boolean; readonly result: unknown }>,
): { readonly placeholders: readonly string[] } | undefined => {
  const step = steps.find((logged) => logged.id === AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP);
  if (step === undefined) return undefined;
  if (step.skipped) return { placeholders: [] };
  if (typeof step.result !== 'string') return undefined;
  return { placeholders: [...new Set(aiAutomationPlaceholdersIn(step.result))].slice(0, AI_AUTOMATION_ORDER_DRAFT_PLACEHOLDERS_KEPT) };
};

const ASK: import('@recued/contracts').AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};

/** The sweep's page of paid orders. */
const SWEEP_PAGE = 100;

export const createAiAutomationOrderWork = (deps: OrderWorkDeps): AiAutomationOrderWork => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);

  /** Step 3c — one case's work at a time. A run's own end, its order's changes, an answer and a sweep each wait for the
   *  one before, so the working that started a run is the one that follows it up (its notice, its next ask) and has
   *  done so when it resolves; the changes the run made then find nothing left to do. No work in a lane waits for its
   *  own lane: a run's order changes are queued behind it, never awaited by it. */
  const lanes = new Map<string, Promise<void>>();
  const inLane = (case_id: string, work: () => Promise<void>): Promise<void> => {
    const next = (lanes.get(case_id) ?? Promise.resolve()).then(work, work);
    const kept = next.catch((error: unknown) => {
      log('ai automation: an order\'s case was not worked', { case_id, error: error instanceof Error ? error.message : String(error) });
    });
    lanes.set(case_id, kept);
    void kept.then(() => { if (lanes.get(case_id) === kept) lanes.delete(case_id); });
    return kept;
  };

  /** The run's source, as the host fills a case's turn from the dish now (`aiAutomationTurnSource`: the automation, the
   *  case, its rank, its grid and reach), with Auto on once the owner switched it on, and the case's decision when the
   *  run is started on one (step 3a). */
  /** D-410 slice 7, part 4 — the template the dish makes documents from now: none named, or unreadable, is none. */
  const templateNow = (dish_id: string): AiAutomationTemplateAtom | null => {
    try {
      return deps.templateOf?.(dish_id) ?? null;
    } catch (error) {
      log('ai automation: a paid document\'s template was not read', { dish_id, error: error instanceof Error ? error.message : String(error) });
      return null;
    }
  };
  /** Slice 7, part 4 — what the automation has learned of a document's send at its ranks, for its cell (ruling 24): its
   *  template's key, kept with its call, and how far it is learned. Never throws: a learning that cannot be read is none,
   *  and the send asks. */
  const learnTemplate = (dish_id: string, source: ExecutionSource, template: AiAutomationTemplateAtom) =>
    (at: { readonly action: ActionRank; readonly term: OpTermId | null }): GridLearning | undefined => {
      const incident_rank = aiAutomationOf(source)?.incident_rank;
      if (incident_rank === undefined) return undefined;
      try {
        const atom = aiAutomationOrderTemplateAtom(template);
        const key_hash = aiAutomationLearnKeyHash({ automation_id: dish_id, action_rank: at.action, incident_rank, term: at.term, atom });
        deps.store.noteLearnKeys({
          dish_id, tool_name: AI_AUTOMATION_ORDER_DELIVER, action_rank: at.action, incident_rank, term: at.term,
          keys: [{ key_hash, atom }],
        });
        // Read by the store's own clock, which stamps each approval it counts.
        const standing = deps.store.learningOf(dish_id, [key_hash]);
        return { keys: [key_hash], per: 'template', learned: standing.learned, approvals: standing.approvals };
      } catch (error) {
        log('ai automation learning was not read', { dish_id, error: error instanceof Error ? error.message : String(error) });
        return undefined;
      }
    };
  /** Slice 7, part 4 — the owner's no, or a send that failed once let go, resets what the action's keys had learned. */
  const unlearn = (action_id: string, reason: 'denied' | 'failed'): void => {
    try {
      deps.store.resetLearning(action_id, reason);
    } catch (error) {
      log('ai automation learning was not reset', { action_id, error: error instanceof Error ? error.message : String(error) });
    }
  };
  const sourceOf = (held: AiAutomationCase, dish: PaidDocumentDish, decided?: AiAutomationRunDecision): ExecutionSource => {
    const turn = aiAutomationTurnSource({
      dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings: dish.ai_automation!, case_id: held.case_id, incident_rank: held.rank,
    });
    return {
      ...turn,
      ai_automation: {
        ...turn.ai_automation,
        ...(deps.autoOn?.(dish.dish_id) === true ? { auto_on: true } : {}),
        ...(decided !== undefined ? { decided } : {}),
      },
    };
  };

  /** What still waits in the case, withdrawn: its action settled first, so an answer that got there first wins and a
   *  late one does nothing, then its ask closed, saying why. `only`: the asks about that action alone. */
  const withdrawWaiting = async (case_id: string, because: string, only?: AiAutomationOrderAction): Promise<void> => {
    for (const waiting of deps.store.waitingAsks(case_id)) {
      if (only !== undefined && waiting.tool_name !== only) continue;
      if (!deps.store.settleAction(waiting.action_id, 'withdrawn')) continue;
      if (waiting.ask_id === undefined || deps.cancelAsk === undefined) continue;
      await deps.cancelAsk(waiting.ask_id, { note: aiAutomationOrderWithdrawnNote(because) }).catch(() => undefined);
    }
  };

  /** One fact, or a no, in the case, and what its step says the host does (§7.1): a case that closed withdraws what
   *  still waits in it; a document made another way withdraws the ask to make it (an order's pin is one-way, so its
   *  document is made once); a dispute raises it to Important at least (ruling 33); and a surfacing is one notice to the
   *  owner. A hand over asks nothing more: nothing in an order's case waits for its time. */
  const stepCase = async (case_id: string, event: AiAutomationCaseEvent): Promise<void> => {
    const stepped = deps.store.step(case_id, event);
    if (stepped === null) return;
    if (stepped.effects.includes('raise')) {
      const raising = deps.store.caseById(case_id);
      if (raising !== null && raisedIncidentRank(raising.rank) !== raising.rank) {
        deps.store.setRank(case_id, raisedIncidentRank(raising.rank));
      }
    }
    if (stepped.effects.includes('close')) await withdrawWaiting(case_id, stepped.because);
    else if (event.kind === 'order' && event.fact === 'made') {
      await withdrawWaiting(case_id, 'its document was made', AI_AUTOMATION_ORDER_GENERATE);
    }
    if (!stepped.effects.includes('surface') || deps.notice === undefined) return;
    const held = deps.store.caseById(case_id);
    const facts = held === null ? undefined : (await deps.store.details(case_id))?.order;
    if (held === null || facts === undefined) return;
    await deps.notice({
      dish_id: held.dish_id, case_id, message: aiAutomationOrderNotice(facts, stepped.because, stepped.life.handed_over),
    }).catch((error: unknown) => {
      log('ai automation: an order\'s notice was not sent', { case_id, error: error instanceof Error ? error.message : String(error) });
    });
  };

  /** An order case, its dish switched over and on, and its order; or nothing to work. */
  const workable = (case_id: string): { held: AiAutomationCase; life: OrderCaseLife; dish: PaidDocumentDish; order: SellerOrder } | null => {
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'order' || held.life.closed) return null;
    const dish = deps.dishById(held.dish_id);
    if (dish?.ai_automation?.switched_over !== true || dish.enabled === false) return null;
    const order = deps.readOrder(held.life.order_key);
    return order === null ? null : { held, life: held.life, dish, order };
  };

  const factsOf = async (held: AiAutomationCase, order: SellerOrder): Promise<AiAutomationOrderFacts | null> => {
    const sealed = (await deps.store.details(held.case_id))?.order;
    if (sealed === undefined) return null;
    // D-410 slice 11 — the AI's draft its case's run read in the document the order holds now, and how its dish makes
    // documents now: a draft read in another document says nothing of this one.
    const draft = held.life.playbook === 'order' ? held.life.draft : undefined;
    const mode = templateNow(held.dish_id)?.mode;
    return {
      ...sealed,
      ...(order.artifact_hash !== null ? { artifact_hash: order.artifact_hash } : {}),
      ...(order.artifact_ref !== null ? documentNamed(order.artifact_ref) : {}),
      ...(draft !== undefined && draft.artifact_hash === order.artifact_hash ? { draft_placeholders: draft.placeholders } : {}),
      ...(mode !== undefined ? { document_mode: mode } : {}),
    };
  };
  /** The document's name and size as its saved file holds them, for its ask; none when it cannot be read. */
  const documentNamed = (record_id: string): Pick<AiAutomationOrderFacts, 'artifact_name' | 'artifact_bytes'> => {
    try {
      const file = deps.documentOf?.(record_id) ?? null;
      if (file === null) return {};
      return {
        ...(file.name.trim() !== '' ? { artifact_name: file.name.trim() } : {}),
        ...(Number.isSafeInteger(file.bytes) && file.bytes > 0 ? { artifact_bytes: file.bytes } : {}),
      };
    } catch (error) {
      log('ai automation: a paid document\'s file was not read', { record_id, error: error instanceof Error ? error.message : String(error) });
      return {};
    }
  };

  /** The case follows its order as it stands now, the lifecycle's own record. A paid order never expires
   *  (`SELLER_ORDER_PHASE_TRANSITIONS`: only an unpaid checkout does), so only these move it. */
  const follow = async (case_id: string): Promise<void> => {
    const held = deps.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'order') return;
    const order = deps.readOrder(held.life.order_key);
    if (order === null) return;
    const at = now();
    if (order.phase === 'complete') {
      if (held.life.state !== 'delivered') await stepCase(case_id, { kind: 'order', at, fact: 'delivered' });
      return;
    }
    if (order.phase === 'refunded') {
      if (held.life.state !== 'refunded') await stepCase(case_id, { kind: 'order', at, fact: 'refunded' });
      return;
    }
    if (order.phase === 'cancelled') {
      if (held.life.state !== 'cancelled') await stepCase(case_id, { kind: 'order', at, fact: 'cancelled' });
      return;
    }
    if (order.artifact_hash !== null && held.life.artifact_hash !== order.artifact_hash) {
      await stepCase(case_id, { kind: 'order', at, fact: 'made', artifact_hash: order.artifact_hash });
    }
  };

  /** Decided once (§7.6): an action of this case for these exact arguments was decided already, unless it was
   *  withdrawn (the case asks again for what it is now). A run that made nothing is not run again on its own: the
   *  owner was told, and a sweep is for what a stop left behind, not a retry. */
  const decidedAlready = (case_id: string, action: AiAutomationOrderAction, args_hash: string): boolean =>
    deps.store.actionsOfCase(case_id, 500).some((logged) => logged.tool_name === action && logged.args_hash === args_hash
      && logged.outcome !== 'withdrawn');

  /** One action, decided once at the case, into its log: run, asked, or refused (a no in the case). Two workings of a
   *  case at once (a sweep, an order's change, a run's own end) decide it once: nothing waits between the check and the
   *  log. */
  const decide = async (
    action: AiAutomationOrderAction, held: AiAutomationCase, dish: PaidDocumentDish, order: SellerOrder,
  ): Promise<void> => {
    const facts = await factsOf(held, order);
    if (facts === null) return;
    // An order that moved while its facts were read (the owner's own run) is left to its change, which takes the step.
    const current = deps.readOrder(order.order_key);
    if (current?.phase !== order.phase || current.artifact_hash !== order.artifact_hash) return;
    const call = action === AI_AUTOMATION_ORDER_GENERATE ? aiAutomationOrderGenerationCall(facts) : aiAutomationOrderDeliveryCall(facts);
    if (!call.ok) return;
    const args_hash = planApproval.computePlanArgsHash(call.args);
    if (decidedAlready(held.case_id, action, args_hash)) return;
    const source = sourceOf(held, dish);
    // D-410 slice 7, part 4 — its send is learned per template (§7.6): the template its dish makes documents from now.
    const template = action === AI_AUTOMATION_ORDER_DELIVER ? templateNow(dish.dish_id) : null;
    const learning = template === null ? undefined : learnTemplate(dish.dish_id, source, template);
    const decision = gridAdmission({
      source, op: action, risk: 'write', args: call.args, terms: call.terms, base: ASK,
      ...(call.send_rule !== undefined ? { sendRule: call.send_rule } : {}),
      ...(learning !== undefined ? { learning } : {}),
    });
    if (decision?.grid === undefined) return;
    const logged = deps.store.logAction({
      case_id: held.case_id, dish_id: dish.dish_id, session_id: held.chat_session_id ?? '', turn_id: `order:${action}`,
      tool_name: action, grid: decision.grid, args_hash, settles: call.settles,
    });
    if (decision.grid.action === 'run') {
      await (action === AI_AUTOMATION_ORDER_GENERATE ? runGeneration(held, dish, order)
        : runDelivery(held, dish, order, facts, facts.artifact_hash!, logged?.action_id));
      return;
    }
    if (decision.grid.action === 'refuse') {
      await stepCase(held.case_id, { kind: 'no', at: now(), cause: 'not_allowed' });
      return;
    }
    if (logged === null) return;
    await askAbout(action, held, facts, call.rows ?? [], aiAutomationAskRows(decision.grid, { inCase: true }), logged.action_id,
      action === AI_AUTOMATION_ORDER_DELIVER ? order.artifact_ref ?? undefined : undefined);
  };

  /** The case's next step, from where it and its order stand: its document made when it has none, then sent. A case the
   *  owner holds is theirs, and a pause decides nothing (nothing logged: the sweep takes it up once the pause ends). */
  const decideNext = async (case_id: string): Promise<void> => {
    const found = workable(case_id);
    if (found === null || found.life.handed_over || deps.paused?.(found.dish.dish_id) !== undefined) return;
    const { held, life, dish, order } = found;
    if (life.state === 'paid' && order.phase === 'paid' && order.artifact_hash === null) {
      await decide(AI_AUTOMATION_ORDER_GENERATE, held, dish, order);
      return;
    }
    if (life.state === 'made' && order.phase === 'fulfilling' && order.artifact_hash !== null) {
      await decide(AI_AUTOMATION_ORDER_DELIVER, held, dish, order);
    }
  };

  const advance = async (case_id: string): Promise<void> => {
    await follow(case_id);
    await decideNext(case_id);
  };

  /** D-200's generation for the order, on the case's decision (3a), as the dish runs it: its own settings (no
   *  `run_id`), the order's form response. What it made is followed from the order, and its sending decided next; a
   *  run that made none surfaces, and one held for the owner's own word is followed when its order moves. */
  const runGeneration = async (held: AiAutomationCase, dish: PaidDocumentDish, order: SellerOrder): Promise<void> => {
    let response: ExecuteResponse | undefined;
    // D-410 slice 11 — its AI's draft, as the run ends: read for a placeholder before its send is decided.
    let drafted: { readonly placeholders: readonly string[] } | undefined;
    try {
      response = await deps.runRecipe({
        recipe_id: dish.recipe_id, dish_id: dish.dish_id, config: { submission_id: order.origin_ref }, trigger_source: 'reactive',
        execution_source: sourceOf(held, dish, { action: AI_AUTOMATION_ORDER_GENERATE, order_key: order.order_key }),
      }, { step_results: { ids: [AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP], sink: (steps) => { drafted = paidDocumentDraftRead(steps); } } });
    } catch (error) {
      log('ai automation: a paid document\'s run did not start', { case_id: held.case_id, error: error instanceof Error ? error.message : String(error) });
    }
    if (response?.awaiting_approval === true) {
      log('ai automation: a paid document\'s run waits for you', { case_id: held.case_id });
      return;
    }
    const made = deps.readOrder(order.order_key)?.artifact_hash ?? null;
    if (made === null) {
      await stepCase(held.case_id, { kind: 'order', at: now(), fact: 'not_made' });
      return;
    }
    // Slice 11 — the document made, kept with what its AI drafted in it, so its send is decided on that draft. A draft
    // the run did not hand over stays unchecked: the order's change records the document alone.
    if (drafted !== undefined) {
      await stepCase(held.case_id, { kind: 'order', at: now(), fact: 'made', artifact_hash: made, draft_placeholders: drafted.placeholders });
    }
    await advance(held.case_id);
  };

  /** Step 3c — D-200's "Approve and deliver" for the order, on the owner's yes: the file the owner was shown (its hash,
   *  which D-200's run checks against the order's own before it approves anything), to that one address, under the
   *  order's own reconciliation id (3a), with the delivery copy of its main dish (a run naming no dish takes it). A run
   *  that left the order undelivered surfaces; one held for the owner's own word is followed when its order moves. */
  const runDelivery = async (
    held: AiAutomationCase, dish: PaidDocumentDish, order: SellerOrder, facts: AiAutomationOrderFacts, reviewed_sha256: string,
    /** Slice 7, part 4 — the action that let it go: a send that leaves the order undelivered resets what it taught. */
    action_id?: string,
  ): Promise<void> => {
    const recipient = aiAutomationOrderRecipient(facts);
    if ('refused' in recipient || order.artifact_ref === null) return;
    let response: ExecuteResponse | undefined;
    try {
      response = await deps.runRecipe({
        recipe_id: AI_AUTOMATION_PAID_DOCUMENT_DELIVERY_RECIPE,
        config: { submission_id: order.origin_ref, reviewed_artifact_sha256: reviewed_sha256 }, trigger_source: 'reactive',
        execution_source: sourceOf(held, dish, {
          action: AI_AUTOMATION_ORDER_DELIVER, order_key: order.order_key, to: recipient.to, artifact_ref: order.artifact_ref,
          reconciliation_id: aiAutomationOrderDeliveryReconciliationId(order.origin_ref),
        }),
      }, {});
    } catch (error) {
      log('ai automation: a paid document\'s delivery did not start', { case_id: held.case_id, error: error instanceof Error ? error.message : String(error) });
    }
    if (response?.awaiting_approval === true) {
      log('ai automation: a paid document\'s delivery waits for you', { case_id: held.case_id });
      return;
    }
    if (deps.readOrder(order.order_key)?.phase !== 'complete') {
      // D-410 slice 7, part 4 — a call that failed once let go resets its keys (D-348 Q4), the owner's yes or a rule's.
      if (action_id !== undefined) unlearn(action_id, 'failed');
      await stepCase(held.case_id, { kind: 'order', at: now(), fact: 'delivery_failed' });
      return;
    }
    await advance(held.case_id);
  };

  const askAbout = async (
    action: AiAutomationOrderAction, held: AiAutomationCase, facts: AiAutomationOrderFacts,
    rows: readonly import('@recued/contracts').AiAutomationAskRow[], why: readonly import('@recued/contracts').AiAutomationAskRow[],
    action_id: string, artifact_ref?: string,
  ): Promise<void> => {
    try {
      const { ask_id } = await deps.ask(aiAutomationOrderAskMessage(action, facts, rows, why), AI_AUTOMATION_ORDER_ASK_OPTIONS[action], {
        kind: AI_AUTOMATION_ORDER_ASK_KIND,
        payload: {
          case_id: held.case_id, action, action_id,
          ...(action !== AI_AUTOMATION_ORDER_GENERATE && facts.artifact_hash !== undefined ? { artifact_hash: facts.artifact_hash } : {}),
          // Step 4a — the file it would send, the order's own pin: its card links its page, read before the yes.
          ...(artifact_ref !== undefined ? { artifact_ref } : {}),
        },
      });
      // Kept with its action, to withdraw it should the case close first. One answered meanwhile keeps none.
      deps.store.noteAsk(action_id, ask_id);
    } catch (error) {
      // A failed request must not prevent the sweep from asking again.
      deps.store.settleAction(action_id, 'withdrawn');
      log('ai automation: an order\'s ask was not raised', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
    }
  };

  const answerNow = async (payload: AiAutomationOrderAskPayload, option: string): Promise<void> => {
    if (option !== 'yes') {
      if (deps.store.settleAction(payload.action_id, 'denied')) {
        // D-410 slice 7, part 4 — the owner's no resets what its keys had learned (D-348 Q4).
        unlearn(payload.action_id, 'denied');
        await stepCase(payload.case_id, { kind: 'no', at: now(), cause: 'denied' });
      }
      return;
    }
    const logged = deps.store.waitingAsks(payload.case_id).find(action => action.action_id === payload.action_id);
    if (logged?.tool_name !== payload.action) return;
    // Read the file and recipient again, then recheck the case, the order and the owner's settings after the read.
    // An obsolete answer must never teach the delivery rule, even when D-200 would have stopped the send.
    const before = workable(payload.case_id);
    const facts = before === null ? null : await factsOf(before.held, before.order);
    const found = workable(payload.case_id);
    if (found === null || facts === null || found.life.handed_over || found.dish.ai_automation?.paused === true
      || deps.paused?.(found.dish.dish_id) !== undefined) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    const { held, life, dish, order } = found;
    const generate = payload.action === AI_AUTOMATION_ORDER_GENERATE;
    const current = generate ? life.state === 'paid' && order.phase === 'paid' && order.artifact_hash === null
      : life.state === 'made' && order.phase === 'fulfilling' && order.artifact_hash === payload.artifact_hash;
    const call = generate ? aiAutomationOrderGenerationCall(facts) : aiAutomationOrderDeliveryCall(facts);
    if (!current || !call.ok || planApproval.computePlanArgsHash(call.args) !== logged.args_hash) {
      deps.store.settleAction(payload.action_id, 'withdrawn');
      return;
    }
    if (!approvalCellAllows(held, dish.ai_automation!, logged)) {
      if (deps.store.settleAction(payload.action_id, 'withdrawn')) {
        await stepCase(payload.case_id, { kind: 'no', at: now(), cause: 'not_allowed' });
      }
      return;
    }
    if (!deps.store.settleAction(payload.action_id, 'approved')) return;
    // D-410 slice 7, part 4 — approved as it was asked: it teaches its keys, where its cell is Ask until learned (ruling 24).
    try {
      const learned = deps.store.teach(payload.action_id);
      if (learned.length > 0) log('ai automation learned', { case_id: payload.case_id, action_id: payload.action_id, keys: learned.length });
    } catch (error) {
      log('ai automation learning was not kept', { action_id: payload.action_id, error: error instanceof Error ? error.message : String(error) });
    }
    if (generate) await runGeneration(held, dish, order);
    else await runDelivery(held, dish, order, facts, payload.artifact_hash!, payload.action_id);
  };

  const work = (case_id: string): Promise<void> => inLane(case_id, () => advance(case_id));

  const orderChanged = async (order: SellerOrder): Promise<void> => {
    const held = deps.store.caseByThread(aiAutomationOrderCaseKey(order.order_key));
    if (held === null || held.life.playbook !== 'order' || aiAutomationOrderKeyOf(held.thread_key) !== order.order_key) return;
    await work(held.case_id);
  };

  const answer = async (raw: Record<string, unknown>, option: string): Promise<void> => {
    const payload = parseAiAutomationOrderAskPayload(raw);
    if (payload !== null) await inLane(payload.case_id, () => answerNow(payload, option));
  };

  /** D-410 ruling 33 — the disputes Stripe created since the last read, each told to the case of the order its payment
   *  paid, within 120 days of that payment: its case raised, and the owner told, once (its case keeps the dispute's id).
   *  A connection read first starts there. A read that fails is tried again by the next sweep, from where it stopped. */
  const readDisputes = async (): Promise<void> => {
    const reads = deps.disputes;
    const orderOf = deps.orderOfPayment;
    if (reads === undefined || orderOf === undefined) return;
    const connection = reads.connection();
    if (connection === undefined) return;
    const at = now();
    const kept = deps.store.orderDisputeReadsOf(connection);
    if (kept === null) {
      deps.store.noteOrderDisputeReads(connection, at);
      return;
    }
    let disputes: readonly StripeDispute[];
    try {
      disputes = await reads.since(connection, kept - AI_AUTOMATION_ORDER_DISPUTE_OVERLAP_MS);
    } catch (error) {
      log('ai automation: Stripe\'s disputes were not read', { connection, error: error instanceof Error ? error.message : String(error) });
      return;
    }
    let zone: string | undefined;
    try { zone = deps.ownerTimeZone?.(); } catch { zone = undefined; }
    for (const dispute of disputes) {
      const order = orderOf(dispute.payment_id);
      if (order === null || order.paid_at === null
        || dispute.created_at > order.paid_at + AI_AUTOMATION_ORDER_DISPUTE_DAYS * 86_400_000) continue;
      const held = deps.store.caseByThread(aiAutomationOrderCaseKey(order.order_key));
      if (held === null || held.life.playbook !== 'order') continue;
      await inLane(held.case_id, () => stepCase(held.case_id, {
        kind: 'order', at, fact: 'disputed', dispute_id: dispute.dispute_id,
        ...(dispute.due_at !== undefined ? { due_on: ownerDay(dispute.due_at, zone) } : {}),
      }));
    }
    deps.store.noteOrderDisputeReads(connection, at);
  };

  const sweep = async (): Promise<void> => {
    if (deps.paidOrders !== undefined && deps.openCase !== undefined) {
      for (let offset = 0; ; offset += SWEEP_PAGE) {
        const page = deps.paidOrders({ limit: SWEEP_PAGE, offset });
        for (const order of page) {
          if (deps.store.caseByThread(aiAutomationOrderCaseKey(order.order_key)) !== null) continue;
          await deps.openCase(order).catch(() => undefined);
        }
        if (page.length < SWEEP_PAGE) break;
      }
    }
    // Each open case, the ones just opened too, from where its order stands.
    for (const open of deps.store.openOrderCases()) await work(open.case_id);
    // D-410 ruling 33 — and Stripe's disputes since the last read.
    await readDisputes();
  };

  return { work, orderChanged, answer, sweep };
};

/** D-410 part 5d, step 3c — when the order sweep runs: soon after boot (the server's runs and asks are up by then), then
 *  every ten minutes. */
export const AI_AUTOMATION_ORDER_SWEEP_FIRST_MS = 30_000;
export const AI_AUTOMATION_ORDER_SWEEP_EVERY_MS = 10 * 60_000;

/** Step 3c — the sweep as `recued serve` runs it: once soon after boot, then every few minutes, never two at once (a
 *  sweep still at work when the next is due lets it pass). What a server stopped between a payment and its case left
 *  behind, and a pause that ended, are taken up; nothing decided is decided again. Returns its stop. */
export const startAiAutomationOrderSweeps = (
  work: Pick<AiAutomationOrderWork, 'sweep'>,
  options: {
    readonly first_ms?: number; readonly every_ms?: number;
    readonly log?: (message: string, detail?: Record<string, unknown>) => void;
  } = {},
): (() => void) => {
  let sweeping = false;
  const once = (): void => {
    if (sweeping) return;
    sweeping = true;
    void work.sweep().catch((error: unknown) => {
      options.log?.('paid orders were not swept', { error: error instanceof Error ? error.message : String(error) });
    }).finally(() => { sweeping = false; });
  };
  const first = setTimeout(once, options.first_ms ?? AI_AUTOMATION_ORDER_SWEEP_FIRST_MS);
  first.unref?.();
  const every = setInterval(once, options.every_ms ?? AI_AUTOMATION_ORDER_SWEEP_EVERY_MS);
  every.unref?.();
  return () => { clearTimeout(first); clearInterval(every); };
};
