export type CustomerAccountWorkAction =
  | { kind: 'review_signoff' | 'review_completion' | 'view_signoff' | 'view_completion'; target_id: string }
  | { kind: 'review_corrections' | 'view_activity' };

export interface CustomerAccountWorkJob {
  job_id: string;
  quote_label: string;
  quote_reference?: string;
  group: 'needs_action' | 'waiting_customer' | 'in_progress';
  next: CustomerAccountWorkAction;
  milestone: { title: string; recorded_at: number };
}

export interface CustomerAccountWork {
  account_id: string;
  customer: string;
  linked_job_count: number;
  unavailable_job_count: number;
  jobs: CustomerAccountWorkJob[];
}
