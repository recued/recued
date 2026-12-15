export interface WebhookDeliveryExpectationSettings {
  event_type: string;
  /** Days of the week, with Sunday as zero. */
  weekdays: number[];
  cutoff: string;
  time_zone: string;
}

export interface WebhookDeliveryExpectation {
  revision: string;
  settings: WebhookDeliveryExpectationSettings;
  status: 'waiting' | 'received' | 'missing' | 'received_late' | 'paused';
  pause_reason?: 'webhook_unavailable' | 'event_unselected';
  cutoff_at?: number;
  next_cutoff_at?: number;
  receipt?: { received_at: number; delivery_id?: string };
}

export interface WebhookDeliveryExpectationSetRequest {
  ingress_id: string;
  expected_revision: string | null;
  /** Null removes the expectation. */
  settings: WebhookDeliveryExpectationSettings | null;
}
