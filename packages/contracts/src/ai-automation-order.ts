/** D-410 part 5d, step 1 — paid documents as an AI automation (§7.6; the owner's ruling, 2026-12-08: "Generate's
 *  dish"): an order's case, keyed by the order rather than a mail thread, and the two actions the automation decides in
 *  it, each once, at the case (as a booking is, part 5c, 3b): making the document, and sending it.
 *
 *  D-200's own runs then go through the gates on the decision (step 3). Making the document creates it inside Recued
 *  (rank 2). Sending it is a send to the order's customer, disclosing the exact PDF, and in part 5 it asks every time:
 *  its AI may have drafted part of it, and only part 7 learns a template. Who gets it is the payer as Stripe names
 *  them, against the email the form gave (§7.6): a different one, or none from Stripe, asks too. */
import { isPinnedCasFileRef } from './ingredient-catalog.js';
import { aiAutomationOf, type AiAutomationAskRow } from './ai-automation-grid.js';
import type { ExecutionSource } from './commits.js';
import type { AiAutomationPreparedCall, DishAiAutomation, AiAutomationWorks } from './ai-automation.js';
import { isSellerOrderKey } from './seller-order.js';
import type { OpTermDeclaration } from './op-terms.js';
// D-410 slice 7, part 4 — a document's send, learned per template.
import type { AiAutomationLearnAtom, AiAutomationTemplateAtom } from './ai-automation-learning.js';

/** The two actions, as the automation's log names them. */
export const AI_AUTOMATION_ORDER_GENERATE = 'paid_document.generate';
export const AI_AUTOMATION_ORDER_DELIVER = 'paid_document.deliver';
export const AI_AUTOMATION_ORDER_ACTIONS = [AI_AUTOMATION_ORDER_GENERATE, AI_AUTOMATION_ORDER_DELIVER] as const;
export type AiAutomationOrderAction = typeof AI_AUTOMATION_ORDER_ACTIONS[number];

/** An order case's key, where a mail case's is its thread's: the order's own (`ord:<offer>:<submission>`). */
const ORDER_CASE_PREFIX = 'order:';
export const aiAutomationOrderCaseKey = (order_key: string): string => `${ORDER_CASE_PREFIX}${order_key}`;
/** The order a case's key names, or null for a mail thread's (or anything else). */
export const aiAutomationOrderKeyOf = (case_key: string): string | null => {
  if (!case_key.startsWith(ORDER_CASE_PREFIX)) return null;
  const order_key = case_key.slice(ORDER_CASE_PREFIX.length);
  return isSellerOrderKey(order_key) ? order_key : null;
};

const SHA256 = /^[0-9a-f]{64}$/;
/** A content hash as the order pins it: 64 lowercase hex. */
export const isAiAutomationArtifactHash = (value: unknown): value is string => typeof value === 'string' && SHA256.test(value);

/** What an order's case knows of it, as the order row and the verified payment hold it. */
export interface AiAutomationOrderFacts {
  readonly order_key: string;
  /** The form response the order was made from (D-199), which D-200's runs take. */
  readonly submission_id: string;
  /** The email the form gave, which D-200 sends the document to and gave Stripe as the customer's. */
  readonly form_email?: string;
  /** The payer's email as Stripe names it on the verified Checkout Session (`customer_details.email`). */
  readonly payer_email?: string;
  /** The document made for the order, once generation attached it: its hash, and what its ask shows of it. */
  readonly artifact_hash?: string;
  readonly artifact_name?: string;
  readonly artifact_bytes?: number;
  /** What was bought and for how much, as the order holds it, for the ask's rows. */
  readonly product_name?: string;
  readonly amount_minor?: number;
  readonly currency?: string;
  /** D-410 slice 11 — the placeholders the AI's draft in this document still holds for someone to fill in, as its
   *  case's run read them (`aiAutomationPlaceholdersIn`): none for a draft with none, or a document made with no AI.
   *  Absent: Recued did not see the document made, so its draft was not checked. */
  readonly draft_placeholders?: readonly string[];
  /** D-410 slice 11 — how its dish makes documents now (D-200's `generation_mode`, as its template is learned): one
   *  that fills its template in writes no AI draft to check. Absent: Recued could not read it. */
  readonly document_mode?: 'static' | 'ai';
}

/** D-410 slice 11 — what an order's case keeps of the AI's draft in the document made for it: that document, by its
 *  hash, and the placeholders the draft still held (none: a draft with none, or no AI draft at all). */
export interface AiAutomationOrderDraft {
  readonly artifact_hash: string;
  readonly placeholders: readonly string[];
}

/** The most placeholders a case keeps of one draft: more than enough to say why its send asks. */
export const AI_AUTOMATION_ORDER_DRAFT_PLACEHOLDERS_KEPT = 8;
const PLACEHOLDER_KEPT = /^\[[^\]]{1,62}\]$/u;

/** A kept draft as it was stored, or none: anything else is none, so its document's send asks every time. */
export const aiAutomationOrderDraftOf = (value: unknown): AiAutomationOrderDraft | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const placeholders = raw.placeholders;
  if (!isAiAutomationArtifactHash(raw.artifact_hash) || !Array.isArray(placeholders)
    || placeholders.length > AI_AUTOMATION_ORDER_DRAFT_PLACEHOLDERS_KEPT
    || !placeholders.every((item) => typeof item === 'string' && PLACEHOLDER_KEPT.test(item))) {
    return undefined;
  }
  return { artifact_hash: raw.artifact_hash, placeholders: [...(placeholders as string[])] };
};

const emailOf = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed !== '' ? trimmed : undefined;
};

/** Who gets the document (§7.6): the email the form gave, which D-200's delivery sends to, held against the payer's as
 *  Stripe names them. The same (letters' case aside): the payment vouches for it. Different, or none from Stripe: it
 *  still goes to the form's, but only once the owner says so. No email on the form: nothing can be sent. */
export type AiAutomationOrderRecipient =
  | { readonly to: string; readonly payer: 'matches' | 'differs' | 'none' }
  | { readonly refused: 'no_email' };

export const aiAutomationOrderRecipient = (
  facts: Pick<AiAutomationOrderFacts, 'form_email' | 'payer_email'>,
): AiAutomationOrderRecipient => {
  const to = emailOf(facts.form_email);
  if (to === undefined) return { refused: 'no_email' };
  const payer = emailOf(facts.payer_email);
  return { to, payer: payer === undefined ? 'none' : payer.toLowerCase() === to.toLowerCase() ? 'matches' : 'differs' };
};

/** The owner's words for the two actions and why each asks or is refused. */
export const AI_AUTOMATION_ORDER_WORDS = {
  generate: 'Make the document',
  deliver: 'Send the document',
  payer_differs: 'the email on the form is not the one Stripe has for the payer',
  payer_none: 'Stripe named no email for the payer',
  no_email: 'The form gave no email, so the document has nowhere to go.',
  no_document: 'No document is made for this order yet.',
  // D-410 slice 11 — a placeholder left in its AI's draft, as a reply's (`AI_AUTOMATION_SEND_RULE_WORDS.placeholder`).
  draft_placeholder: 'its AI\'s draft still holds a placeholder for someone to fill in',
  draft_unchecked: 'Recued did not see this document made, so its draft was not checked for a placeholder',
} as const;

const orderRows = (facts: AiAutomationOrderFacts): AiAutomationAskRow[] => [
  ...(facts.product_name !== undefined ? [{ label: 'Order', value: facts.product_name }] : []),
  ...(facts.amount_minor !== undefined && facts.currency !== undefined
    ? [{ label: 'Paid', value: `${(facts.amount_minor / 100).toFixed(2)} ${facts.currency.toUpperCase()}` }] : []),
];

/** Making the document (§7.6): D-200's generation for the order, which creates it inside Recued and nothing more. */
export const aiAutomationOrderGenerationCall = (facts: AiAutomationOrderFacts): AiAutomationPreparedCall => ({
  ok: true,
  args: { order_key: facts.order_key, submission_id: facts.submission_id },
  terms: [{ term: 'create_inside' }],
  settles: `${facts.order_key}#document`,
  rows: orderRows(facts),
});

/** D-410 slice 7, part 4 — what a document's send is learned as (§7.6): the template it is made from, never the
 *  customer it goes to. */
export const aiAutomationOrderTemplateAtom = (template: AiAutomationTemplateAtom): AiAutomationLearnAtom =>
  ({ op: AI_AUTOMATION_ORDER_DELIVER, template });

/** The send's terms: the document, to the person the order is for. Its pieces are the call's own arguments, so its
 *  ask and its learning (part 7) read the same values. */
const DELIVERY_TERMS: readonly OpTermDeclaration[] = [{
  term: 'send',
  counterparty: { kind: 'person', from: [{ arg: 'to' }] },
  discloses: { from: [{ arg: 'artifact_hash' }] },
  measure: { kind: 'count' },
  promises: { from: [{ arg: 'artifact_hash' }] },
  purpose: { is: 'notice' },
}];

/** Sending the document (§7.6): the exact PDF the order pins, to the form's email, once per order. Refused before
 *  anything is asked when there is no document or nowhere to send it. Learned per template (slice 7, part 4,
 *  `aiAutomationOrderTemplateAtom`): its cell decides, Ask until learned at most for a send that is no Reply (§4's ⚠);
 *  a payer the payment does not vouch for asks every time (`send_rule`), saying why, and so (slice 11) does a document
 *  whose AI's draft still holds a placeholder, or whose draft Recued did not see made: a template learned is no word on
 *  one customer's draft. */
export const aiAutomationOrderDeliveryCall = (facts: AiAutomationOrderFacts): AiAutomationPreparedCall => {
  if (!isAiAutomationArtifactHash(facts.artifact_hash)) {
    return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_ORDER_WORDS.no_document };
  }
  const recipient = aiAutomationOrderRecipient(facts);
  if ('refused' in recipient) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_ORDER_WORDS.no_email };
  const payerWords = recipient.payer === 'differs' ? AI_AUTOMATION_ORDER_WORDS.payer_differs
    : recipient.payer === 'none' ? AI_AUTOMATION_ORDER_WORDS.payer_none : undefined;
  const payerRow = recipient.payer === 'matches' ? 'The same as the payer at Stripe'
    : recipient.payer === 'differs' ? `Stripe has ${emailOf(facts.payer_email)!} for the payer` : 'Stripe named none';
  // D-410 slice 11 — its AI's draft, as its case's run read it (driven live: "Preparation Date: [Date]"). Unread, it is
  // unchecked, unless its dish writes no AI draft.
  const draftWords = facts.draft_placeholders !== undefined
    ? facts.draft_placeholders.length > 0
      ? `${AI_AUTOMATION_ORDER_WORDS.draft_placeholder}: ${facts.draft_placeholders.join(', ')}` : undefined
    : facts.document_mode === 'static' ? undefined : AI_AUTOMATION_ORDER_WORDS.draft_unchecked;
  const sendRule = [payerWords, draftWords].filter((words): words is string => words !== undefined).join('; ');
  return {
    ok: true,
    args: { order_key: facts.order_key, submission_id: facts.submission_id, to: recipient.to, artifact_hash: facts.artifact_hash },
    terms: DELIVERY_TERMS,
    settles: `${facts.order_key}#delivery`,
    // D-410 slice 7, part 4 — a document's content is learned per template (§7.6), so only a payer the payment does not
    // vouch for, or (slice 11) a draft left unfinished or unchecked, asks every time; the rest is its cell's, which for a
    // send that is no Reply is Ask until learned at most.
    ...(sendRule !== '' ? { send_rule: sendRule } : {}),
    rows: [
      { label: 'To', value: recipient.to },
      { label: 'Payer', value: payerRow },
      ...orderRows(facts),
      {
        label: 'Document',
        value: [facts.artifact_name ?? 'The PDF',
          ...(facts.artifact_bytes !== undefined ? [`${String(Math.max(1, Math.round(facts.artifact_bytes / 1024)))} KB`] : []),
          `SHA-256 ${facts.artifact_hash}`].join(' · '),
      },
    ],
  };
};

// ────────────────────────────────────────────────────────────────
// D-410 part 5d, step 3a — a run on its case's decision
// ────────────────────────────────────────────────────────────────

/** What its automation decided at its case, carried by the run the host starts on it (§7.6: decided once, at the case).
 *  The run is D-200's own; its writes that belong to the decision go through the gates on it
 *  (`aiAutomationRunDecisionCovers`), and every other write is decided as any is. Only the host sets it: a run's source
 *  is the host's (`aiAutomationOf`), and nothing in the run writes one. */
export type AiAutomationRunDecision =
  /** Making the document for the order. */
  | { readonly action: typeof AI_AUTOMATION_ORDER_GENERATE; readonly order_key: string }
  /** Sending that exact document (by its file) to that one address, under that send's own reconciliation id. */
  | {
    readonly action: typeof AI_AUTOMATION_ORDER_DELIVER; readonly order_key: string; readonly to: string;
    readonly artifact_ref: string; readonly reconciliation_id: string;
  };

/** The reconciliation id D-200's delivery sends the document under (`approve-deliver-paid-document`), one per order. */
export const aiAutomationOrderDeliveryReconciliationId = (submission_id: string): string =>
  `ord:paid-doc:${submission_id.trim()}:delivery`;

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** The decision a run's source carries, or none: one that is not a decision is none. */
export const aiAutomationRunDecisionOf = (source: ExecutionSource | undefined): AiAutomationRunDecision | undefined => {
  const decided: unknown = aiAutomationOf(source)?.decided;
  if (decided === null || typeof decided !== 'object' || Array.isArray(decided)) return undefined;
  const raw = decided as Record<string, unknown>;
  if (!isSellerOrderKey(raw.order_key)) return undefined;
  if (raw.action === AI_AUTOMATION_ORDER_GENERATE) return { action: AI_AUTOMATION_ORDER_GENERATE, order_key: raw.order_key };
  if (raw.action !== AI_AUTOMATION_ORDER_DELIVER || !nonEmpty(raw.to) || !nonEmpty(raw.artifact_ref) || !nonEmpty(raw.reconciliation_id)) {
    return undefined;
  }
  return {
    action: AI_AUTOMATION_ORDER_DELIVER, order_key: raw.order_key, to: raw.to.trim(), artifact_ref: raw.artifact_ref,
    reconciliation_id: raw.reconciliation_id,
  };
};

/** D-200's writes, by each name a gate gives them: a kernel op's backing slug or id; a pack op's qualified id, its
 *  recipe's dotted form, or its bare key (a manifest that names none). */
const TRANSITION_OPS: ReadonlySet<string> = new Set(['seller-order-transition', 'core.seller.order.transition']);
const ATTACH_OPS: ReadonlySet<string> = new Set(['seller-order-attach-artifact', 'core.seller.order.attach-artifact']);
const SEND_OPS: ReadonlySet<string> = new Set(['mail-send', 'core.mail.send']);
const RECONCILE_OPS: ReadonlySet<string> = new Set(['mail-sent-reconcile', 'core.mail.sent.reconcile']);
/** What making the document writes inside Recued alone: the template rendered, the reference read into Markdown, the
 *  PDF converted. Each is a file of the owner's. A pack op's qualified id names its INGREDIENT (`pandoc`), its recipe's
 *  dotted form its PACK (`pandoc-pack`): this said `recued-core/pandoc-pack.…`, a name no gate gives, so the PDF step
 *  asked again after the owner's Make it (found by slice 11, driven live). */
const GENERATE_FILE_OPS: ReadonlySet<string> = new Set([
  'file-render-markdown-template', 'core.storage.file.render-markdown-template',
  'recued-core/pandoc.document.markdown_to_pdf', 'recued-core.pandoc-pack.document.markdown_to_pdf', 'document.markdown_to_pdf',
  'recued-core/docling.document.to_markdown', 'recued-core.docling.document.to_markdown', 'document.to_markdown',
]);
const DELIVERY_PHASES: ReadonlySet<unknown> = new Set(['approved', 'delivering', 'complete']);

/** A list that holds exactly one string, or that string alone. */
const onlyOne = (value: unknown): string | undefined => {
  const list = Array.isArray(value) ? value : [value];
  return list.length === 1 && typeof list[0] === 'string' ? list[0].trim() : undefined;
};
const noneIn = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.length === 0);

/** Whether a write of the run belongs to the decision it carries. Making the document: the order's own move to
 *  fulfilling, its artifact attached, and its files made. Sending it: the order's own moves to approved, delivering and
 *  complete, the one send of that exact file to that one address (no copies to anyone) under the order's own
 *  reconciliation id, and that send's reconciling. Anything else, the same op on another order included, is not. */
export const aiAutomationRunDecisionCovers = (
  decided: AiAutomationRunDecision, op: string, args: Readonly<Record<string, unknown>> | undefined,
): boolean => {
  const a = args ?? {};
  if (decided.action === AI_AUTOMATION_ORDER_GENERATE) {
    if (GENERATE_FILE_OPS.has(op)) return true;
    if (ATTACH_OPS.has(op)) return a.order_key === decided.order_key;
    return TRANSITION_OPS.has(op) && a.order_key === decided.order_key && a.next_phase === 'fulfilling';
  }
  if (TRANSITION_OPS.has(op)) return a.order_key === decided.order_key && DELIVERY_PHASES.has(a.next_phase);
  if (SEND_OPS.has(op)) {
    return onlyOne(a.to)?.toLowerCase() === decided.to.toLowerCase() && noneIn(a.cc) && noneIn(a.bcc)
      && onlyOne(a.attachments) === decided.artifact_ref && a.reconciliation_id === decided.reconciliation_id;
  }
  return RECONCILE_OPS.has(op) && a.reconciliation_id === decided.reconciliation_id;
};

// ────────────────────────────────────────────────────────────────
// D-410 part 5d, step 3b — an order's ask
// ────────────────────────────────────────────────────────────────

/** The kind of an order's ask, whose handler is wired at every boot, so one raised before a restart is answered after. */
export const AI_AUTOMATION_ORDER_ASK_KIND = 'ai_automation.order';

/** Its answers, by action: the action, or not this one. */
export const AI_AUTOMATION_ORDER_ASK_OPTIONS: Readonly<Record<AiAutomationOrderAction, ReadonlyArray<{
  readonly id: 'yes' | 'no'; readonly label: string;
}>>> = {
  [AI_AUTOMATION_ORDER_GENERATE]: [{ id: 'yes', label: 'Make it' }, { id: 'no', label: 'Not this one' }],
  [AI_AUTOMATION_ORDER_DELIVER]: [{ id: 'yes', label: 'Send it' }, { id: 'no', label: 'Not this one' }],
};

/** What an order's ask carries back to its handler: the case, the action and its entry in the log, and, for a send, the
 *  document it asked about (a newer one made meanwhile is not the one the owner said yes to). */
export interface AiAutomationOrderAskPayload {
  readonly case_id: string;
  readonly action: AiAutomationOrderAction;
  readonly action_id: string;
  readonly artifact_hash?: string;
  /** D-410 part 5d, step 4a — the file a send's ask would send, the order's own pin (its record, with `artifact_hash`):
   *  its card links its page in the app, where it is read before the yes. */
  readonly artifact_ref?: string;
}

export const parseAiAutomationOrderAskPayload = (value: unknown): AiAutomationOrderAskPayload | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!nonEmpty(raw.case_id) || !nonEmpty(raw.action_id)) return null;
  if (raw.action !== AI_AUTOMATION_ORDER_GENERATE && raw.action !== AI_AUTOMATION_ORDER_DELIVER) return null;
  if (raw.artifact_hash !== undefined && !isAiAutomationArtifactHash(raw.artifact_hash)) return null;
  // A file only as the order pins it: its record and its hash together (`isPinnedCasFileRef` owns both formats).
  if (raw.artifact_ref !== undefined
    && !isPinnedCasFileRef({ backing: 'cas', record_id: raw.artifact_ref, content_sha256: raw.artifact_hash })) return null;
  return {
    case_id: raw.case_id, action: raw.action, action_id: raw.action_id,
    ...(raw.artifact_hash !== undefined ? { artifact_hash: raw.artifact_hash } : {}),
    ...(typeof raw.artifact_ref === 'string' ? { artifact_ref: raw.artifact_ref } : {}),
  };
};

/** An order's ask as the owner reads it: what it would do for which order, the call's rows, and why it asks. */
export const aiAutomationOrderAskMessage = (
  action: AiAutomationOrderAction, facts: AiAutomationOrderFacts, rows: readonly AiAutomationAskRow[],
  why: readonly AiAutomationAskRow[],
): { readonly title: string; readonly text: string } => ({
  title: action === AI_AUTOMATION_ORDER_GENERATE
    ? `Make the document for ${facts.product_name ?? 'a paid order'}?`
    : `Send the document for ${facts.product_name ?? 'a paid order'}?`,
  text: [...rows, ...why].map((row) => `${row.label}: ${row.value}`).join('\n'),
});

/** D-410 part 5d, step 3b — the owner's notice about an order's case that surfaced (§7.1): which order, whose, and why
 *  it needs them; handed over, that the case is theirs now. Its place is the automation's own page, its log, until an
 *  order's case has a place of its own (step 4). */
export const aiAutomationOrderNotice = (
  facts: AiAutomationOrderFacts, because: string, handed_over: boolean,
): { readonly title: string; readonly text: string } => ({
  title: 'AI automation: an order needs you',
  text: `${facts.product_name !== undefined ? `The order for “${facts.product_name}”` : 'A paid order'}`
    + `${(facts.form_email?.trim() ?? '') !== '' ? ` (${facts.form_email!.trim()})` : ''} needs you: ${because}.`
    + (handed_over ? ' The case is yours now: the automation does nothing more in it until you hand it back.' : ''),
});

/** D-410 part 5d, step 3b — what an order's ask says once it was withdrawn: the case closed, or its document was made
 *  another way, before the owner answered. Whatever answers it after does nothing. */
export const aiAutomationOrderWithdrawnNote = (because: string): string => `Withdrawn: ${because}. Answering it does nothing now.`;

// ────────────────────────────────────────────────────────────────
// D-410 part 5d — which automation works an order (step 2's rule; step 4c, shared with the app)
// ────────────────────────────────────────────────────────────────

/** A switched-over paid-documents automation, with the offer it names. */
export interface PaidDocumentAutomation {
  readonly dish_id: string;
  readonly offer_id?: string;
}

/** The switched-over paid-documents automations among the owner's dishes: a dish on and switched over, whose recipe's
 *  automation works paid documents, with the offer it names. */
export const paidDocumentAutomationsOf = (
  dishes: ReadonlyArray<{
    readonly dish_id: string; readonly recipe_id: string; readonly enabled?: boolean; readonly ai_automation?: DishAiAutomation;
  }>,
  worksOf: (recipe_id: string) => AiAutomationWorks | undefined,
): PaidDocumentAutomation[] => dishes.flatMap((dish) => {
  const settings = dish.ai_automation;
  if (settings?.switched_over !== true || dish.enabled === false || worksOf(dish.recipe_id) !== 'paid_documents') return [];
  return [{ dish_id: dish.dish_id, ...(settings.paid_documents?.offer_id !== undefined ? { offer_id: settings.paid_documents.offer_id } : {}) }];
});

export type PaidDocumentRoute = { readonly dish_id: string } | { readonly none: 'no_automation' | 'several_automations' };

/** The automation that works an order of this offer: the one that names it; else the one that names none, if exactly
 *  one does. Two that name it, or two that name none and nothing names it, would each have it: neither does. */
export const paidDocumentAutomationFor = (
  offer_id: string, automations: readonly PaidDocumentAutomation[],
): PaidDocumentRoute => {
  const named = automations.filter((automation) => automation.offer_id === offer_id);
  if (named.length > 0) return named.length === 1 ? { dish_id: named[0]!.dish_id } : { none: 'several_automations' };
  const unnamed = automations.filter((automation) => automation.offer_id === undefined);
  if (unnamed.length === 1) return { dish_id: unnamed[0]!.dish_id };
  return { none: unnamed.length === 0 ? 'no_automation' : 'several_automations' };
};

/** D-410 part 5d, step 4c — the other automations an automation shares its orders with, by the rule above: those that
 *  name the same offer, or, naming none, those that name none too. While any does, none of them works those orders: each
 *  is left to the owner. Empty: it alone works its orders. */
export const paidDocumentClaimShared = (
  automation: PaidDocumentAutomation, automations: readonly PaidDocumentAutomation[],
): PaidDocumentAutomation[] => automations.filter((other) => other.dish_id !== automation.dish_id && other.offer_id === automation.offer_id);
