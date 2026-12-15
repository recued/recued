import type { MailDraftCreateRequest } from './mail-drafts.js';
import type { MailMessageRef } from './mail-compose/message.js';
import type { QuoteCompletionDeliverable, QuoteCompletionDeliverableSelection } from './quote-completion.js';

export const PURCHASE_ORDER_MAIL_PREFIX = 'po_r_';
export const isPurchaseOrderMailReference = (input: unknown): input is `po_r_${string}` =>
  typeof input === 'string' && input.startsWith(PURCHASE_ORDER_MAIL_PREFIX);

export interface PurchaseTerms {
  supplier: string;
  supplier_email: string;
  approver_email: string;
  description: string;
  amount: string;
  currency: string;
  needed_on: string;
}

export type PurchaseRequestState = 'draft' | 'waiting' | 'expired' | 'approved' | 'declined' | 'ordered';

export interface PurchaseRequest extends PurchaseTerms {
  id: string;
  job_id: string;
  job_label: string;
  revision: number;
  state: PurchaseRequestState;
  quote: QuoteCompletionDeliverable;
  quote_available: boolean;
  origin?: Pick<MailMessageRef, 'slug' | 'record_id'>;
  review?: { endpoint_id: string; expires_at: number; decided_at?: number };
  order?: { number: string; sender: string; reference?: string; sent_at?: number; delivery_pending: boolean };
}

export type PurchaseRequestRead = { job_id: string; after?: string; request_id?: string; compare?: true };

export interface PurchaseRequestPage {
  requests: PurchaseRequest[];
  next?: string;
  comparisons_supported?: true;
}

type Editable = PurchaseTerms & { quote: QuoteCompletionDeliverableSelection };
type Expected = { id: string; revision: number };

export type PurchaseRequestChange =
  | { action: 'create'; job_id: string; key: string; terms: Editable; origin?: Pick<MailMessageRef, 'slug' | 'record_id'> }
  | (Expected & { action: 'revise'; terms: Editable })
  | (Expected & { action: 'review'; endpoint_id: string | null })
  | (Expected & { action: 'draft_order'; sender: string; replace_draft?: string })
  | (Expected & { action: 'record_ordered'; reference: string });

export interface PurchaseRequestChangeResult {
  request: PurchaseRequest;
  share_url_once?: string;
  mail_draft?: MailDraftCreateRequest;
}

export type PurchaseComparisonTerms = Pick<PurchaseTerms, 'description' | 'currency' | 'needed_on'>;

export type SupplierQuoteFreight = { kind: 'included' } | { kind: 'extra'; amount: string } | { kind: 'unknown' };

export interface SupplierQuoteTerms {
  supplier: string;
  supplier_email: string;
  quoted_total: string;
  freight: SupplierQuoteFreight;
  delivery_on: string | null;
  valid_through: string | null;
  scope: 'matches' | 'different' | 'unconfirmed';
  quoted_scope: string;
}

export interface SupplierQuote extends SupplierQuoteTerms {
  id: string;
  quote: QuoteCompletionDeliverable;
  origin?: PurchaseRequest['origin'];
  quote_available: boolean;
  delivered_total: string | null;
}

export interface PurchaseComparison {
  id: string;
  job_id: string;
  revision: number;
  terms: PurchaseComparisonTerms;
  offers: SupplierQuote[];
  decision?: { offer_id: string; request_id: string; reason: string; recorded_at: number };
}

export type PurchaseComparisonRead = { job_id: string; after?: string; comparison_id?: string };
export interface PurchaseComparisonPage {
  comparisons: PurchaseComparison[];
  next?: string;
}

type ComparisonExpected = { id: string; revision: number };

export type PurchaseComparisonChange =
  | { action: 'create'; job_id: string; id: string; terms: PurchaseComparisonTerms }
  | (ComparisonExpected & { action: 'revise'; terms: PurchaseComparisonTerms })
  | (ComparisonExpected & { action: 'save_offer'; offer_id: string; terms: SupplierQuoteTerms;
      quote?: QuoteCompletionDeliverableSelection; origin?: PurchaseRequest['origin'] })
  | (ComparisonExpected & { action: 'remove_offer'; offer_id: string })
  | (ComparisonExpected & { action: 'choose'; offer_id: string; approver_email: string; reason: string });

export interface PurchaseComparisonChangeResult {
  comparison: PurchaseComparison;
  request?: PurchaseRequest;
}
