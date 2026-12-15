import type { RecordsPackRef } from './records.js';

interface RecordsFieldEditScope {
  owner: RecordsPackRef;
  entity: string;
  field: string;
  value: string;
}

export interface RecordsFieldEditReviewRequest extends RecordsFieldEditScope {
  record_ids: string[];
}

export interface RecordsFieldEditRowRef {
  id: string;
  revision: string;
}

export interface RecordsFieldEditReview {
  field: string;
  value: string;
  revision: string;
  rows: Array<RecordsFieldEditRowRef & { label: string; before: string | null }>;
}

export interface RecordsFieldEditApplyRequest extends RecordsFieldEditScope {
  request_id: string;
  review_revision: string;
  rows: RecordsFieldEditRowRef[];
}

export interface RecordsFieldEditResult {
  request_id: string;
  changed: number;
  unchanged: number;
}
