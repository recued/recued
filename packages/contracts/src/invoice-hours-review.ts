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
