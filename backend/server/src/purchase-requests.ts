import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DAY_MS, PURCHASE_ORDER_MAIL_PREFIX, RpcError, customerDayText, exactAmountText, parseMailDraftContent, validateApprovalLinkConfig,
  type ApprovalLinkConfig, type EndpointSummary, type MailDraftCreateRequest,
  type PurchaseRequest, type PurchaseRequestChange, type PurchaseRequestChangeResult, type PurchaseRequestPage,
  type PurchaseRequestRead, type PurchaseTerms, type QuoteCompletionDeliverable,
  type PurchaseComparison, type PurchaseComparisonChange, type PurchaseComparisonChangeResult,
  type PurchaseComparisonPage, type PurchaseComparisonRead, type PurchaseComparisonTerms, type SupplierQuote, type SupplierQuoteTerms,
} from '@recued/contracts';
import { commitLocalTransaction } from './local-transaction.js';
import { buildShareUrl, generateBearerSecret, generateEndpointId } from './ports/reception/token-primitives.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import { parseApprovalLinkConfig } from './ports/reception/transformations/approval-link.js';
import type { QuoteCompletionFiles } from './quote-completion-files.js';
import { EARLIER_WRITING } from './customer-reminder-service.js';
import { createMailSendClaimStore } from './storage/mail-send-claim-store.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';
import type { ApprovalIntentStore } from './storage/reception-approval-store.js';

interface Row {
  number: number;
  id: string;
  job_id: string;
  job_label: string;
  revision: number;
  terms: string;
  origin: string | null;
  creation_hash: string;
  endpoint_id: string | null;
  expires_at: number | null;
  order_mail: string | null;
  order_sender: string | null;
  order_reference: string | null;
}
type SavedTerms = PurchaseTerms & { quote: QuoteCompletionDeliverable };
type SavedOffer = Omit<SupplierQuote, 'quote_available' | 'delivered_total'>;
type SavedDecision = NonNullable<PurchaseComparison['decision']> & { selection_hash: string };
interface ComparisonRow {
  number: number;
  id: string;
  job_id: string;
  revision: number;
  creation_hash: string;
  terms: string;
  offers: string;
  decision: string | null;
}
type ReviewOptions = { actor: string; pepper: Buffer; baseUrl: string; checkEnable(endpoint: EndpointSummary, now: number): void };
type MailInput = { reconciliation_id?: unknown; instance?: unknown; to?: unknown; cc?: unknown; bcc?: unknown;
  subject?: unknown; body_text?: unknown; body_html?: unknown; attachments?: unknown; in_reply_to?: unknown; reply_to?: unknown };

const REVISION_EXPIRY_DAYS = 7;
const REQUEST_ID = /^prq_[0-9a-f-]{36}$/u;
const COMPARISON_ID = /^pcmp_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const OFFER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const COMPARISONS_PER_PAGE = 25;
const MAX_COMPARISON_OFFERS = 20;
const EMAIL = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/u;
const fingerprint = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const stale = (): never => { throw new RpcError('purchase_request_changed', 'The purchase request changed. Refresh it and review the current details.', 409); };
const text = (value: unknown, max: number, message: string): string =>
  typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : bad(message);
const oneLine = (value: unknown, max: number, message: string): string => text(value, max, message).replace(/\s+/gu, ' ');
const email = (value: unknown, label: string) => {
  const address = text(value, 254, 'Enter ' + label + ' email address.').toLowerCase();
  return EMAIL.test(address) ? address : bad('Enter ' + label + ' email address.');
};
const purchaseDate = (value: unknown, message = 'Choose a valid needed-by date.'): string => {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/u.test(value)) return bad(message);
  const instant = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value ? value : bad(message);
};
const purchaseTotal = (value: unknown, message = 'Enter a positive total.', allowZero = false): string => {
  const amount = text(value, 14, message);
  if (!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/u.test(amount) || (!allowZero && Number(amount) <= 0)) return bad(message);
  return amount;
};
const purchaseCurrency = (value: unknown): string => {
  const currency = text(value, 3, 'Enter a three-letter currency code.').toUpperCase();
  if (!/^[A-Z]{3}$/u.test(currency)) return bad('Enter a three-letter currency code.');
  return currency;
};
const optionalText = (value: unknown, max: number, message: string): string =>
  value === undefined || (typeof value === 'string' && !value.trim()) ? '' : text(value, max, message);
const purchaseOrigin = (input: PurchaseRequest['origin']): PurchaseRequest['origin'] => input ? {
  slug: text(input.slug, 200, 'Open the supplier email again.'),
  record_id: text(input.record_id, 400, 'Open the supplier email again.'),
} : undefined;

const comparisonTerms = (input: PurchaseComparisonTerms): PurchaseComparisonTerms => {
  if (!input || typeof input !== 'object') return bad('Enter the purchase scope, currency, and needed-by date.');
  return {
    description: text(input.description, 340, 'Describe what is being bought in up to 340 characters.'),
    currency: purchaseCurrency(input.currency),
    needed_on: purchaseDate(input.needed_on),
  };
};
const supplierTerms = (input: SupplierQuoteTerms): SupplierQuoteTerms => {
  if (!input || typeof input !== 'object' || !input.freight) return bad('Enter the supplier quote details.');
  const { scope } = input;
  if (scope !== 'matches' && scope !== 'different' && scope !== 'unconfirmed') return bad('Choose what this quote covers.');
  const quoted_scope = scope === 'different'
    ? text(input.quoted_scope, 340, 'Describe the supplier’s quoted scope in up to 340 characters.')
    : '';
  const { kind } = input.freight;
  if (kind !== 'included' && kind !== 'extra' && kind !== 'unknown') return bad('Choose how freight is quoted.');
  return {
    supplier: oneLine(input.supplier, 100, 'Enter a supplier name of up to 100 characters.'),
    supplier_email: email(input.supplier_email, 'a supplier'),
    quoted_total: purchaseTotal(input.quoted_total, 'Enter the supplier’s quoted total.'),
    freight: kind === 'extra' ? { kind, amount: purchaseTotal(input.freight.amount, 'Enter the extra freight cost.', true) } : { kind },
    delivery_on: input.delivery_on == null ? null : purchaseDate(input.delivery_on, 'Choose a valid promised arrival date.'),
    valid_through: input.valid_through == null ? null : purchaseDate(input.valid_through, 'Choose a valid quote expiry date.'),
    scope, quoted_scope,
  };
};
const deliveredTotal = (offer: SupplierQuoteTerms): string | null => {
  if (offer.freight.kind === 'unknown') return null;
  if (offer.freight.kind === 'included') return offer.quoted_total;
  // Purchase amounts allow up to three decimals. Sum the scaled integers so
  // the amount reviewed and sent on the order never relies on binary rounding.
  const scaled = (value: string): number => {
    const [units, fraction = ''] = value.split('.');
    return Number(units) * 1000 + Number(fraction.padEnd(3, '0'));
  };
  const sum = scaled(offer.quoted_total) + scaled(offer.freight.amount);
  const fraction = String(sum % 1000).padStart(3, '0').replace(/0+$/u, '');
  return String(Math.floor(sum / 1000)) + (fraction ? '.' + fraction : '');
};
const termsOf = (row: Row): SavedTerms => JSON.parse(row.terms) as SavedTerms;
type Writing = readonly [amount: (amount: string, currency: string) => string, day: (day: string) => string, earlier?: true];
const WRITING: Writing = [exactAmountText, customerDayText];
const orderNumber = (row: Row) => 'PO-' + String(row.number).padStart(5, '0');
const orderLines = (row: Row, terms: SavedTerms, [amount, day]: Writing = WRITING) => [
  'Supplier ' + terms.supplier, 'Order to ' + terms.supplier_email, 'Job ' + row.job_label, terms.description,
  'Total ' + amount(terms.amount, terms.currency), 'Needed by ' + day(terms.needed_on),
  'Supplier quote ' + terms.quote.filename,
].join('\n');
const reviewText = (row: Row, terms: SavedTerms, writing?: Writing) =>
  orderLines(row, terms, writing) + '\nRequest revision ' + row.revision;
const sent = (status?: string) => status === 'sent' || status === 'confirmed' || status === 'reconciled';
const unsettled = (status?: string) => status !== undefined && !sent(status) && status !== 'not_sent' && status !== 'released';

export const createPurchaseRequests = (deps: {
  db: Database.Database;
  endpoints: PublicEndpointRegistryStore;
  intents: Pick<ApprovalIntentStore, 'create' | 'findByEndpoint'>;
  files: QuoteCompletionFiles;
  job(id: string): { label: string; archived: boolean } | undefined;
  now(): number;
}) => {
  const { db, endpoints, intents, files } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS customer_job_purchase_requests (
      number INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE, creation_key TEXT NOT NULL UNIQUE, creation_hash TEXT NOT NULL,
      job_id TEXT NOT NULL, job_label TEXT NOT NULL, revision INTEGER NOT NULL, terms TEXT NOT NULL, origin TEXT,
      endpoint_id TEXT UNIQUE, expires_at INTEGER, order_mail TEXT UNIQUE, order_sender TEXT, order_reference TEXT
    );
    CREATE INDEX IF NOT EXISTS customer_job_purchase_requests_job
      ON customer_job_purchase_requests(job_id, number);
    CREATE TABLE IF NOT EXISTS customer_job_purchase_comparisons (
      number INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE, job_id TEXT NOT NULL, creation_hash TEXT NOT NULL,
      revision INTEGER NOT NULL, terms TEXT NOT NULL, offers TEXT NOT NULL, decision TEXT
    );
    CREATE INDEX IF NOT EXISTS customer_job_purchase_comparisons_job
      ON customer_job_purchase_comparisons(job_id, number DESC);
  `);
  const claims = createMailSendClaimStore(db);
  const byId = db.prepare<[string], Row>('SELECT * FROM customer_job_purchase_requests WHERE id=?');
  const byKey = db.prepare<[string], Row>('SELECT * FROM customer_job_purchase_requests WHERE creation_key=?');
  const byOrder = db.prepare<[string], Row>('SELECT * FROM customer_job_purchase_requests WHERE order_mail=?');
  const page = db.prepare<[string, number], Row>(`
    SELECT * FROM customer_job_purchase_requests WHERE job_id=? AND number>? ORDER BY number LIMIT 51
  `);
  const comparisonById = db.prepare<[string], ComparisonRow>('SELECT * FROM customer_job_purchase_comparisons WHERE id=?');
  const comparisonPage = db.prepare<[string, number, number], ComparisonRow>(`
    SELECT * FROM customer_job_purchase_comparisons WHERE job_id=? AND number<? ORDER BY number DESC LIMIT ?
  `);
  const updateComparison = db.prepare(`UPDATE customer_job_purchase_comparisons
    SET revision=revision+1, terms=@terms, offers=@offers, decision=@decision WHERE id=@id RETURNING *`);
  const load = (id: string): Row => {
    if (typeof id !== 'string' || !REQUEST_ID.test(id)) return bad('Choose a purchase request.');
    const row = byId.get(id);
    if (!row) throw new RpcError('not_found', 'This purchase request is unavailable.', 404);
    return row;
  };
  const requireJob = (id: string, writing = false) => {
    if (typeof id !== 'string' || !id || id.length > 160) return bad('Choose a job.');
    const job = deps.job(id);
    if (!job) throw new RpcError('not_found', 'The linked job is unavailable.', 404);
    if (writing && job.archived) throw new RpcError('purchase_job_archived', 'Reopen the job before changing its purchase requests.', 409);
    return job;
  };
  const capture = (input: Extract<PurchaseRequestChange, { action: 'create' }>['terms']): SavedTerms => {
    if (!input || typeof input !== 'object') return bad('Enter the purchase details.');
    const supplier_email = email(input.supplier_email, 'a supplier');
    const approver_email = email(input.approver_email, 'an approver');
    if (supplier_email === approver_email) return bad('Choose an approver other than the supplier.');
    const amount = purchaseTotal(input.amount);
    const currency = purchaseCurrency(input.currency);
    const supplier = oneLine(input.supplier, 100, 'Enter a supplier name of up to 100 characters.');
    const description = text(input.description, 340, 'Describe what is being bought in up to 340 characters.');
    const needed_on = purchaseDate(input.needed_on);
    const [quote] = files.capture([input.quote]);
    if (!quote) return bad('Choose a saved supplier quote.');
    return { supplier, supplier_email, approver_email, description, amount, currency, needed_on, quote };
  };
  const reviewIntent = (row: Row) => {
    if (!row.endpoint_id) return;
    const intent = intents.findByEndpoint(row.endpoint_id);
    if (intent?.target_id === row.id && intent.action_kind === 'approve_wording'
      && intent.metadata.purchase_revision === row.revision) return intent;
  };
  const sendClaim = (row: Row) => row.order_mail ? claims.get(row.order_mail) : null;
  const view = (row: Row): PurchaseRequest => {
    const terms = termsOf(row);
    const decision = reviewIntent(row);
    const claim = sendClaim(row);
    const endpoint = row.endpoint_id && endpoints.findById(row.endpoint_id);
    const quote_available = files.available(terms.quote);
    const state: PurchaseRequest['state'] = row.order_reference || sent(claim?.status) ? 'ordered'
      : decision?.consumed_at != null && decision.metadata.outcome_kind === 'approve' ? 'approved'
        : decision?.consumed_at != null && decision.metadata.outcome_kind === 'reject' ? 'declined'
          : !row.endpoint_id ? 'draft'
            : endpoint && endpoint.enabled && endpoint.revoked_at === null && row.expires_at! > deps.now() && quote_available ? 'waiting' : 'expired';
    return { ...terms, id: row.id, job_id: row.job_id, job_label: row.job_label, revision: row.revision, state, quote_available,
      ...(row.origin ? { origin: JSON.parse(row.origin) as PurchaseRequest['origin'] } : {}),
      ...(row.endpoint_id ? { review: { endpoint_id: row.endpoint_id, expires_at: row.expires_at!,
        ...(decision?.consumed_at != null ? { decided_at: decision.consumed_at } : {}) } } : {}),
      ...(row.order_mail || row.order_reference ? { order: {
        number: orderNumber(row), sender: row.order_sender ?? '', delivery_pending: unsettled(claim?.status),
        ...(row.order_reference ? { reference: row.order_reference } : {}),
        ...(sent(claim?.status) && claim?.sent_at != null ? { sent_at: claim.sent_at } : {}),
      } } : {}),
    };
  };
  /** How the approval of this request writes its total and day. Its order is held to the same words, so a draft made before an
   *  update still matches after it. */
  const writingOf = (row: Row, terms: SavedTerms): Writing => {
    const link = row.endpoint_id ? endpoints.findById(row.endpoint_id) : null;
    const asked = link && parseApprovalLinkConfig(link.metadata)?.context_raw.summary;
    return asked === reviewText(row, terms, EARLIER_WRITING) ? EARLIER_WRITING : WRITING;
  };
  const mailDraft = (row: Row): MailDraftCreateRequest => {
    const terms = termsOf(row);
    const number = orderNumber(row);
    return { idempotency_key: row.order_mail!, content: parseMailDraftContent({
      sender_mail_instance: row.order_sender!, to: [terms.supplier_email],
      subject: 'Purchase order ' + number + ' — ' + row.job_label.slice(0, 120),
      body_format: 'text', reconciliation_id: row.order_mail!,
      body: `Hello ${terms.supplier},\n\nPlease confirm purchase order ${number} for the following.\n\n${orderLines(row, terms, writingOf(row, terms))}\n\nThank you.`,
    }) };
  };
  const checkQuote = (row: Row) => {
    if (!files.available(termsOf(row).quote)) throw new RpcError('purchase_quote_unavailable', 'The reviewed quote is unavailable. Choose a saved quote and request approval again.', 409);
  };
  const openReview = (config: ApprovalLinkConfig, endpoint: string) => {
    const row = byId.get(config.on_action.target_id);
    if (!row || row.endpoint_id !== endpoint || !row.expires_at || row.expires_at <= deps.now()
      || !reviewIntent(row) || !files.available(termsOf(row).quote)) return undefined;
    const terms = termsOf(row);
    const expected = linkOptions(row, terms, writingOf(row, terms));
    if (config.on_action.on_approve_action !== 'purchase_request' || config.action_kind !== expected.action_kind
      || config.context_raw.summary !== expected.context_raw.summary
      || config.visitor_field_constraints.require_email_match !== expected.visitor_field_constraints.require_email_match) return undefined;
    const job = deps.job(row.job_id);
    return job && !job.archived ? row : undefined;
  };
  const setReview = db.prepare('UPDATE customer_job_purchase_requests SET endpoint_id=?,expires_at=? WHERE id=?');
  const setOrder = db.prepare('UPDATE customer_job_purchase_requests SET order_mail=?,order_sender=? WHERE id=?');
  const linkOptions = (row: Row, terms: SavedTerms, writing?: Writing): ApprovalLinkConfig => {
    return {
      display_name: 'Purchase request ' + orderNumber(row).slice(3),
      action_kind: 'approve_wording',
      prompt: 'Do you approve this purchase for the job?',
      context_raw: { summary: reviewText(row, terms, writing) },
      visitor_field_constraints: { name: 'optional', email: 'required', require_email_match: terms.approver_email },
      expiry_days: REVISION_EXPIRY_DAYS, on_action: { target_id: row.id, on_approve_action: 'purchase_request' },
      success_message: 'Your purchase decision has been recorded.',
    };
  };
  const revoke = (id: string | null) => {
    if (id) endpoints.revoke({ endpoint_id: id, now: deps.now(), reason: 'purchase_request_revised' });
  };
  const makeReview = (row: Row, options: ReviewOptions) => {
    const config = linkOptions(row, termsOf(row));
    const invalid = validateApprovalLinkConfig(config)[0];
    if (invalid) return bad(invalid.detail);
    const now = deps.now(), expires = now + REVISION_EXPIRY_DAYS * DAY_MS;
    const endpoint = generateEndpointId(), secret = generateBearerSecret();
    const created = endpoints.create({
      endpoint_id: endpoint, kind: 'approval_link', expires_at: expires, created_at: now, created_by_client_id: options.actor,
      packet_declaration: { packet_kind: 'approval_link_packet',
        source_query_ref: { kind: 'reception_approval_intent', intent_id: endpoint } },
      bearer_secret_hmac: computeBearerHmac(secret, options.pepper), long_lived_acknowledged_at: null,
      metadata: { ...config },
    });
    intents.create({ intent_id: endpoint, endpoint_id: endpoint, action_kind: 'approve_wording', target_id: row.id,
      metadata: { purchase_revision: row.revision } });
    options.checkEnable(created, now);
    if (endpoints.enable(endpoint, now) !== 'enabled') throw new Error('Unable to enable the purchase review link.');
    revoke(row.endpoint_id);
    setReview.run(endpoint, expires, row.id);
    return buildShareUrl({ base_url: options.baseUrl, kind: 'approval_link', endpoint_id: endpoint, bearer_secret: secret });
  };
  const makeRequest = (input: Extract<PurchaseRequestChange, { action: 'create' }>): PurchaseRequestChangeResult => {
    const key = text(input.key, 80, 'A purchase request key is required.');
    const creationHash = fingerprint([input.job_id, input.terms, input.origin ?? null]);
    const prior = byKey.get(key);
    if (prior) {
      if (prior.creation_hash !== creationHash) return stale();
      return { request: view(prior) };
    }
    const job = requireJob(input.job_id, true);
    return { request: insertRequest(input.job_id, job.label, key, creationHash, capture(input.terms), purchaseOrigin(input.origin)) };
  };
  const insertRequest = (jobId: string, jobLabel: string, key: string, creationHash: string, terms: SavedTerms,
    origin: PurchaseRequest['origin']): PurchaseRequest => {
    const id = 'prq_' + randomUUID();
    const label = jobLabel.replace(/\s+/gu, ' ').trim().slice(0, 120);
    db.prepare(`INSERT INTO customer_job_purchase_requests
      (id, creation_key, creation_hash, job_id, job_label, revision, terms, origin) VALUES (?,?,?,?,?,1,?,?)`)
      .run(id, key, creationHash, jobId, label, JSON.stringify(terms), origin ? JSON.stringify(origin) : null);
    return view(load(id));
  };
  const comparisonId = (id: unknown): string =>
    typeof id === 'string' && COMPARISON_ID.test(id) ? id : bad('Choose a quote comparison.');
  const loadComparison = (id: unknown): ComparisonRow => {
    const row = comparisonById.get(comparisonId(id));
    if (!row) throw new RpcError('not_found', 'This quote comparison is unavailable.', 404);
    return row;
  };
  const savedOffers = (row: ComparisonRow): SavedOffer[] => JSON.parse(row.offers) as SavedOffer[];
  const viewComparison = (row: ComparisonRow): PurchaseComparison => {
    const selection = row.decision ? JSON.parse(row.decision) as SavedDecision : undefined;
    return {
      id: row.id, job_id: row.job_id, revision: row.revision, terms: JSON.parse(row.terms) as PurchaseComparisonTerms,
      offers: savedOffers(row).map(offer => ({
        ...offer, quote_available: files.available(offer.quote), delivered_total: deliveredTotal(offer),
      })),
      ...(selection ? { decision: { offer_id: selection.offer_id, request_id: selection.request_id,
        reason: selection.reason, recorded_at: selection.recorded_at } } : {}),
    };
  };
  const comparisonChanged = (): never => {
    throw new RpcError('purchase_comparison_changed', 'The quote comparison changed. Refresh it before continuing.', 409);
  };
  const saveComparison = (row: ComparisonRow): PurchaseComparison =>
    viewComparison(updateComparison.get(row) as ComparisonRow);

  return {
    readComparisons(input: PurchaseComparisonRead): PurchaseComparisonPage {
      requireJob(input?.job_id);
      const cursor = input.comparison_id ?? input.after;
      const selected = cursor === undefined ? undefined : loadComparison(cursor);
      if (selected && selected.job_id !== input.job_id) return bad('Choose this job’s quote comparisons.');
      if (input.comparison_id && selected) return { comparisons: [viewComparison(selected)] };
      const rows = comparisonPage.all(input.job_id, selected?.number ?? Number.MAX_SAFE_INTEGER, COMPARISONS_PER_PAGE + 1);
      return {
        comparisons: rows.slice(0, COMPARISONS_PER_PAGE).map(viewComparison),
        ...(rows.length > COMPARISONS_PER_PAGE ? { next: rows[COMPARISONS_PER_PAGE - 1]!.id } : {}),
      };
    },
    changeComparison(input: PurchaseComparisonChange): PurchaseComparisonChangeResult {
      return commitLocalTransaction(db, () => {
        if (!input || typeof input !== 'object') return bad('Choose a quote comparison action.');
        if (input.action === 'create') {
          const id = comparisonId(input.id);
          requireJob(input.job_id, true);
          const terms = comparisonTerms(input.terms);
          const creationHash = fingerprint([input.job_id, terms]);
          const prior = comparisonById.get(id);
          if (prior) {
            if (prior.creation_hash !== creationHash) return comparisonChanged();
            return { comparison: viewComparison(prior) };
          }
          db.prepare(`INSERT INTO customer_job_purchase_comparisons
            (id, job_id, creation_hash, terms, revision, offers) VALUES (?,?,?,?,1,'[]')`)
            .run(id, input.job_id, creationHash, JSON.stringify(terms));
          return { comparison: viewComparison(loadComparison(id)) };
        }

        const row = loadComparison(input.id);
        const terms = JSON.parse(row.terms) as PurchaseComparisonTerms;
        const offers = savedOffers(row);
        if (input.action === 'choose') {
          const approverEmail = email(input.approver_email, 'an approver');
          const reason = optionalText(input.reason, 500, 'Enter a reason of up to 500 characters.');
          const hash = fingerprint([input.revision, input.offer_id, approverEmail, reason]);
          if (row.decision) {
            const decision = JSON.parse(row.decision) as SavedDecision;
            if (decision.selection_hash !== hash) return comparisonChanged();
            return { comparison: viewComparison(row), request: view(load(decision.request_id)) };
          }
          if (row.revision !== input.revision) return comparisonChanged();
          const job = requireJob(row.job_id, true);
          const chosen = offers.find(offer => offer.id === input.offer_id);
          if (!chosen || offers.length < 2) return bad('Add at least two quotes and choose one to use.');
          if (!files.available(chosen.quote)) return bad('The selected quote is unavailable. Choose a saved version.');
          if (chosen.supplier_email === approverEmail) return bad('Choose an approver other than the supplier.');
          const total = deliveredTotal(chosen);
          if (total === null || chosen.scope === 'unconfirmed') return bad('Confirm freight and the quoted scope before using this quote.');
          const request = insertRequest(row.job_id, job.label, randomUUID(), hash, {
            supplier: chosen.supplier, supplier_email: chosen.supplier_email, approver_email: approverEmail,
            description: chosen.scope === 'different' ? chosen.quoted_scope : terms.description,
            amount: purchaseTotal(total), currency: terms.currency, needed_on: terms.needed_on, quote: chosen.quote,
          }, chosen.origin);
          const decision: SavedDecision = { offer_id: chosen.id, request_id: request.id, reason, recorded_at: deps.now(), selection_hash: hash };
          return { comparison: saveComparison({ ...row, decision: JSON.stringify(decision) }), request };
        }

        requireJob(row.job_id, true);
        if (row.revision !== input.revision || row.decision) return comparisonChanged();
        if (input.action === 'revise') {
          const next = comparisonTerms(input.terms);
          if (offers.length && terms.currency !== next.currency) return bad('Remove the saved quotes before changing the comparison currency.');
          const reviewedOffers = terms.description === next.description ? offers
            : offers.map(offer => offer.scope === 'matches' ? { ...offer, scope: 'unconfirmed' as const } : offer);
          return { comparison: saveComparison({ ...row, terms: JSON.stringify(next), offers: JSON.stringify(reviewedOffers) }) };
        }
        if (input.action === 'save_offer') {
          if (typeof input.offer_id !== 'string' || !OFFER_ID.test(input.offer_id)) return bad('Choose a supplier quote.');
          const prior = offers.find(offer => offer.id === input.offer_id);
          if (!prior && offers.length >= MAX_COMPARISON_OFFERS) return bad(`A comparison can hold up to ${MAX_COMPARISON_OFFERS} quotes.`);
          const quote = input.quote ? files.capture([input.quote])[0] : prior?.quote;
          if (!quote) return bad('Choose a saved supplier quote.');
          const origin = input.quote ? purchaseOrigin(input.origin) : prior?.origin;
          const offer: SavedOffer = { ...supplierTerms(input.terms), id: input.offer_id, quote, ...(origin && { origin }) };
          const total = deliveredTotal(offer);
          if (total !== null) purchaseTotal(total, 'The delivered total is too large.');
          const next = prior ? offers.map(item => item.id === offer.id ? offer : item) : [...offers, offer];
          return { comparison: saveComparison({ ...row, offers: JSON.stringify(next) }) };
        }
        if (input.action === 'remove_offer') {
          const next = offers.filter(offer => offer.id !== input.offer_id);
          if (next.length === offers.length) return bad('Choose a supplier quote to remove.');
          return { comparison: saveComparison({ ...row, offers: JSON.stringify(next) }) };
        }
        return bad('Choose a quote comparison action.');
      });
    },
    read(input: PurchaseRequestRead): PurchaseRequestPage {
      requireJob(input?.job_id);
      const capability = input.compare === true ? { comparisons_supported: true as const } : {};
      const after = input.after === undefined ? undefined : load(input.after);
      if (after && after.job_id !== input.job_id) return bad('Choose this job’s purchase requests.');
      if (input.request_id !== undefined) {
        const request = load(input.request_id);
        if (request.job_id !== input.job_id) return bad('Choose this job’s purchase requests.');
        return { requests: [view(request)], ...capability };
      }
      const rows = page.all(input.job_id, after?.number ?? 0);
      return { requests: rows.slice(0, 50).map(view), ...(rows.length > 50 ? { next: rows[49]!.id } : {}), ...capability };
    },
    change(input: PurchaseRequestChange, reviewOptions: () => ReviewOptions): PurchaseRequestChangeResult {
      return commitLocalTransaction(db, () => {
        if (!input || typeof input !== 'object') return bad('Choose a purchase request action.');
        if (input.action === 'create') return makeRequest(input);
        const row = load(input.id);
        requireJob(row.job_id, true);
        if (row.revision !== input.revision) return stale();
        const current = view(row);
        if (input.action === 'revise') {
          if (current.state === 'ordered' || current.order?.delivery_pending) return stale();
          const updated = capture(input.terms);
          if (JSON.stringify(updated) === row.terms) return { request: current };
          revoke(row.endpoint_id);
          db.prepare(`UPDATE customer_job_purchase_requests SET revision=revision+1,terms=?,endpoint_id=NULL,expires_at=NULL,
            order_mail=NULL,order_sender=NULL WHERE id=?`).run(JSON.stringify(updated), row.id);
        } else if (input.action === 'review') {
          if (input.endpoint_id !== row.endpoint_id || current.state === 'approved' || current.state === 'ordered') return stale();
          checkQuote(row);
          const share_url_once = makeReview(row, reviewOptions());
          return { request: view(load(row.id)), share_url_once };
        } else if (input.action === 'draft_order') {
          if (current.state !== 'approved') return stale();
          checkQuote(row);
          const sender = text(input.sender, 128, 'Choose a Mail account.');
          const replacing = input.replace_draft !== undefined;
          if (replacing && input.replace_draft !== row.order_mail) return stale();
          if ((replacing || sender !== row.order_sender) && current.order?.delivery_pending) return stale();
          if (replacing || sender !== row.order_sender) {
            const generation = replacing ? randomUUID() : null;
            setOrder.run(PURCHASE_ORDER_MAIL_PREFIX + fingerprint([row.id, row.revision, row.endpoint_id, sender, generation]), sender, row.id);
          }
          const updated = load(row.id);
          return { request: view(updated), mail_draft: mailDraft(updated) };
        } else if (input.action === 'record_ordered') {
          if (current.state !== 'approved' && current.state !== 'ordered' || current.order?.delivery_pending) return stale();
          const reference = oneLine(input.reference, 120, 'Enter the supplier order reference.');
          db.prepare('UPDATE customer_job_purchase_requests SET order_reference=? WHERE id=?').run(reference, row.id);
        } else return bad('Choose a purchase request action.');
        return { request: view(load(row.id)) };
      });
    },
    checkLink(config: ApprovalLinkConfig, endpoint: string): string | null {
      return openReview(config, endpoint) ? null : 'This purchase review is unavailable. Ask the requester for the current link.';
    },
    deliverablesForLink(config: ApprovalLinkConfig, endpoint: string) {
      const row = openReview(config, endpoint);
      return row ? [{ number: 1, file: termsOf(row).quote }] : [];
    },
    stageDeliverable: files.stage,
    guardSend(input: MailInput): () => void {
      const reference = input.reconciliation_id;
      const row = typeof reference === 'string' ? byOrder.get(reference) : undefined;
      if (!row) return stale();
      const expected = mailDraft(row).content;
      const empty = (value: unknown) => value === undefined || value === null || Array.isArray(value) && value.length === 0;
      if (input.instance !== expected.sender_mail_instance || !Array.isArray(input.to) || input.to.length !== 1
        || input.to[0] !== expected.to[0] || input.subject !== expected.subject
        || typeof input.body_text !== 'string' || input.body_text.trim() !== expected.body.trim()
        || !empty(input.cc) || !empty(input.bcc) || !empty(input.attachments) || !empty(input.body_html)
        || !empty(input.in_reply_to) || !empty(input.reply_to)) {
        return bad('The order email must match the approved supplier, amount and terms. Revise the request to change them.');
      }
      const assert = () => {
        const current = load(row.id);
        requireJob(current.job_id, true);
        if (current.order_mail !== reference || current.revision !== row.revision || view(current).state !== 'approved') return stale();
        checkQuote(current);
      };
      assert();
      return assert;
    },
  };
};
export type PurchaseRequests = ReturnType<typeof createPurchaseRequests>;
