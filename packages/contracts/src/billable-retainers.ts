/** Hours included in a calendar month for one Billable Hours engagement. */
export interface RetainerEngagement {
  id: string;
  label: string;
  client: string;
  currency: string;
  revision: string;
}

export interface RetainerTerms {
  starts_month: string;
  included_minutes: number;
  overage_rate_cents: number;
  currency: string;
  alert_percent: number;
}

export interface RetainerEngagementPage {
  engagements: RetainerEngagement[];
  current_month: string;
  next_cursor?: string;
}

export interface RetainerMonthRequest {
  engagement_id: string;
  engagement_revision: string;
  month: string;
}

export interface RetainerSaveRequest extends RetainerMonthRequest {
  review_revision: string;
  terms: Omit<RetainerTerms, 'currency'>;
}

export interface RetainerMonthEntry {
  id: string;
  worked_on: string;
  description: string;
  minutes: number;
  included_minutes: number;
  overage_minutes: number;
}

export interface RetainerCloseReceipt {
  closed_at: number;
  item_id?: string;
}

export interface RetainerMonthReview {
  engagement: RetainerEngagement;
  month: string;
  revision: string;
  terms?: RetainerTerms;
  entries: RetainerMonthEntry[];
  used_minutes: number;
  remaining_minutes: number;
  overage_minutes: number;
  overage_amount_cents: number;
  warning?: string;
  can_close: boolean;
  closed?: RetainerCloseReceipt;
}

export interface RetainerCloseRequest extends RetainerMonthRequest {
  review_revision: string;
}

export interface RetainerReminder {
  engagement: RetainerEngagement;
  month: string;
  used_minutes: number;
  included_minutes: number;
}
