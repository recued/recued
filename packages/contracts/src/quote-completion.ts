/** Completion confirms delivery of a released agreement. Customer replies are
 * evidence; the owner separately approves closing or reopening its local task. */
export const QUOTE_COMPLETION_RECIPE = 'reception-quote-completion-review';
export const QUOTE_COMPLETION_SCOPE_MAX = 4_000;
export const QUOTE_COMPLETION_DELIVERABLE_LIMIT = 10;
export const QUOTE_COMPLETION_STATES = ['draft', 'publishing', 'waiting', 'accepted',
  'corrections_requested', 'superseded', 'cancelled', 'closed', 'reopened'] as const;
export type QuoteCompletionState = (typeof QUOTE_COMPLETION_STATES)[number];

export type QuoteCompletionDeliverableSelection =
  | { file_id: string; selection_revision: string }
  | { file_id: string; version_key: string; content_hash: string };

/** Saved in the completion and receipt. The file identity carries no download authority. */
export interface QuoteCompletionDeliverable {
  file_id: string;
  version_key: string;
  content_hash: string;
  filename: string;
  version_saved_at: number;
  size_bytes: number;
}

export interface QuoteCompletionPrepareInput {
  signoff_id: string;
  delivery_summary: string;
  expiry_days?: number;
  deliverables?: QuoteCompletionDeliverableSelection[];
}
export interface QuoteCompletionResponse {
  decision: 'accepted' | 'corrections_requested' | 'not_recorded' | 'unavailable';
  received_at: number | null;
  recorded_at: number | null;
  /** Paired owner view only. Customer receipts omit visitor free text. */
  corrections?: string;
}
export interface QuoteCompletionSummary {
  completion_id: string;
  signoff_id: string;
  root_signoff_id: string;
  customer: string;
  quote_label: string;
  business_name: string;
  agreed_scope: string;
  delivery_summary: string;
  customer_preview: string;
  deliverables?: QuoteCompletionDeliverable[];
  state: QuoteCompletionState;
  availability: 'current' | 'expired' | 'superseded' | 'unavailable';
  created_at: number;
  expires_at: number;
  endpoint_id: string | null;
  response: QuoteCompletionResponse;
  owner_action: { action: 'close' | 'reopen'; recorded_at: number } | null;
  review?: 'not_queued' | 'waiting' | 'running' | 'closed';
  /** The run of that review. Absent until it is queued; older servers omit it. */
  review_run_id?: string;
}
export interface QuoteCompletionPrepareResult {
  completion: QuoteCompletionSummary;
  preview_hash: string;
  /** Review freshness, separate from completion.expires_at. Older servers omit it. */
  preview_expires_at?: number;
  preview_server_now?: number;
  customer_preview: string;
}
export interface QuoteCompletionPublishInput { completion_id: string;preview_hash: string;remember_link_for_reminders?: boolean }
export interface QuoteCompletionPublishResult { completion: QuoteCompletionSummary; share_url: string }
export interface QuoteCompletionResumeResult extends QuoteCompletionPrepareResult {
  expiry_days: number;
}
export interface QuoteCompletionCancelInput { completion_id: string }
export interface QuoteCompletionListInput {
  signoff_id?: string;
  review_only?: boolean;
  limit?: number;
  cursor?: string;
}
export interface QuoteCompletionListResult {
  completions: QuoteCompletionSummary[]; next_cursor?: string;
  deliverables_supported?: true;
  /** Server time sampled for this response; absent on older servers. */
  server_now?: number;
}
export interface QuoteCompletionReviewInput {
  completion_id: string;
  expected_plan_hash: string;
  summary: string;
}
export interface QuoteCompletionReviewResult {
  completion_id: string;
  task_id: string;
  action: 'close' | 'reopen';
  already_reviewed: boolean;
}
/** A receipt captures the request, canonical decision and recorded owner action.
 * It excludes contact identity, share links, task snapshots and reply comments. */
export type QuoteCompletionReceiptEntry = Omit<QuoteCompletionSummary, 'availability' | 'review' | 'endpoint_id' | 'response' | 'deliverables'> & {
  response: Omit<QuoteCompletionResponse, 'corrections'>;
  deliverables?: Array<Omit<QuoteCompletionDeliverable, 'file_id'>>;
};
