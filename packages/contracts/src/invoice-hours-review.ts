export interface InvoiceHoursEngagement {
  id: string;
  label: string;
  client: string;
  client_contact?: string;
  currency: string;
  rate_per_hour: number;
  revision: string;
}

export interface InvoiceHoursEngagementPage {
  engagements: InvoiceHoursEngagement[];
  next_cursor?: string;
}

export interface InvoiceHoursRange {
  engagement_id: string;
  from: string;
  through: string;
}

/** From the oldest eligible entry to the newest. An engagement can have
 * ordinary time before its first retainer month. */
export interface UnbilledEngagement extends InvoiceHoursRange {
  client: string;
  label: string;
  currency: string;
  minutes: number;
  amount_cents: number;
  prior_months_cents: number;
}

/** One snapshot through the same local calendar day used by Review hours.
 * Amounts are estimates at current rates, rounded on each entry. */
export interface UnbilledHoursOverview {
  through: string;
  engagements: UnbilledEngagement[];
  totals: { currency: string; amount_cents: number; prior_months_cents: number }[];
  has_retainer_time: boolean;
  unpriced_entries: number;
}

export interface InvoiceHoursReviewRequest extends InvoiceHoursRange {
  cursor?: string;
}

export interface InvoiceHoursSelection {
  id: string;
  revision: string;
}

export interface InvoiceHoursRow extends InvoiceHoursSelection {
  worked_on: string;
  task: string;
  description: string;
  minutes: number;
  amount_cents: number;
}

export interface InvoiceHoursReview {
  engagement: InvoiceHoursEngagement;
  entries: InvoiceHoursRow[];
  next_cursor?: string;
}

export interface InvoiceHoursApplyRequest extends InvoiceHoursRange {
  engagement_revision: string;
  entries: InvoiceHoursSelection[];
  request_id: string;
}

export interface InvoiceHoursApplyResult {
  items: { entry_id: string; item_id: string }[];
  currency: string;
  total_cents: number;
}
