/** Paired owner only. Amounts are integral units at the currency's own precision. */
export interface ClaimPurchase {
  token: string;
  merchant: string;
  date: string;
  category: string;
  currency: string;
  amount_minor: number;
  filename?: string;
}
export interface ClaimReceipt {
  record_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  blob_hash: string;
}
export interface ExpenseClaimSummary {
  id: string;
  revision: number;
  period: string;
  payer: string;
  purpose: string;
  status: 'draft' | 'submitted' | 'paid' | 'void';
  currency: string;
  total_minor: number;
  paid_minor: number;
  count: number;
  submitted_on?: string;
}
export interface ExpenseClaim extends ExpenseClaimSummary {
  lines: (ClaimPurchase & { receipt?: ClaimReceipt })[];
  repayments: { amount_minor: number; paid_on: string; reference: string }[];
}
export interface ExpenseClaimsOverview {
  period: string;
  /** When present, no purchases from the incomplete review may be selected. */
  purchase_issue?: string;
  available: ClaimPurchase[];
  needs_review: number;
  reserved: number;
  claims: ExpenseClaimSummary[];
}
export interface ExpenseClaimCreate {
  request_id: string;
  payer: string;
  purpose: string;
  period: string;
  tokens: string[];
  include_receipts: boolean;
}
export type ExpenseClaimAction =
  | { action: 'submit'; submitted_on: string }
  | { action: 'repay'; amount: string; paid_on: string; reference: string }
  | { action: 'undo_repayment' | 'void' };
export type ExpenseClaimChange = { id: string; revision: number; request_id: string } & ExpenseClaimAction;
