import type { RecordsPackRef } from './records.js';

export interface RecordsDuplicateScope {
  owner: RecordsPackRef;
  entity: string;
}

export interface RecordsDuplicateRow {
  id: string;
  incarnation: string;
  label: string;
}

export interface RecordsDuplicateListRequest extends RecordsDuplicateScope {
  match_field?: string;
  pair_offset?: number;
  history_offset?: number;
}

export interface RecordsDuplicateReceipt {
  receipt_id: string;
  kept_id: string;
  removed_id: string;
  kept_label?: string;
  merged_at: number;
  expires_at: number;
  undone_at?: number;
}

export interface RecordsDuplicateList {
  fields: Array<{ key: string; label: string }>;
  pairs: Array<{ match: string; rows: [RecordsDuplicateRow, RecordsDuplicateRow] }>;
  next_pair_offset?: number;
  history: RecordsDuplicateReceipt[];
  next_history_offset?: number;
}

export interface RecordsDuplicateReviewRequest extends RecordsDuplicateScope {
  match_field: string;
  keeper: Pick<RecordsDuplicateRow, 'id' | 'incarnation'>;
  duplicate: Pick<RecordsDuplicateRow, 'id' | 'incarnation'>;
}

export interface RecordsDuplicateReview {
  revision: string;
  match: string;
  keeper: RecordsDuplicateRow;
  duplicate: RecordsDuplicateRow;
  fields: Array<{
    key: string;
    label: string;
    keeper: string | null;
    duplicate: string | null;
    can_take_duplicate: boolean;
  }>;
  links: Array<{
    label: string;
    entity: string;
    pack_slug?: string;
    field?: string;
    disposition: 'move' | 'combine' | 'between_duplicates';
  }>;
  blockers: string[];
}

export interface RecordsDuplicateMergeRequest extends RecordsDuplicateReviewRequest {
  review_revision: string;
  request_id: string;
  take_fields: string[];
}

export interface RecordsDuplicateUndoRequest extends RecordsDuplicateScope {
  receipt_id: string;
}
