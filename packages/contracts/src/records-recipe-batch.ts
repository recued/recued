import type { RecordsPackRef } from './records.js';

export const RECORDS_RECIPE_BATCH_MAX = 25;

export type RecipeBatchItemState = 'queued' | 'running' | 'awaiting_approval' | 'awaiting_peer'
  | 'succeeded' | 'retryable' | 'failed' | 'needs_review' | 'blocked' | 'cancelled';

export interface RecordsRecipeBatchScope {
  owner: RecordsPackRef;
  entity: string;
}

export interface RecordsRecipeBatchListRequest extends RecordsRecipeBatchScope {
  include_batch_id?: string;
}

export interface RecordsRecipeBatchSelection extends RecordsRecipeBatchScope {
  record_ids: string[];
  source_batch_id?: string;
}

/** Omit record_ids to review every eligible row from the source batch. */
export type RecordsRecipeBatchPreviewRequest = RecordsRecipeBatchSelection
  | (RecordsRecipeBatchScope & { source_batch_id: string; record_ids?: never });

export interface RecordsRecipeBatchChoice {
  recipe_id: string;
  name: string;
  revision: string;
  missing_settings: string[];
}

export interface RecordsRecipeBatchPreview {
  selection_revision: string;
  source_batch_id?: string;
  records: { id: string; label: string; revision: number }[];
  recipes: RecordsRecipeBatchChoice[];
}

export interface RecordsRecipeBatchStart extends RecordsRecipeBatchSelection {
  request_id: string;
  selection_revision: string;
  recipe_id: string;
  recipe_revision: string;
}

export interface RecordsRecipeBatchItem {
  record_id: string;
  state: RecipeBatchItemState;
  attempt: number;
  run_id?: string;
  detail?: string;
  successor_batch_id?: string;
}

export interface RecordsRecipeBatch {
  batch_id: string;
  recipe_id: string;
  recipe_name: string;
  created_at: number;
  source_batch_id?: string;
  /** Absent on servers that predate recovery reviews. */
  remaining_count?: number;
  items: RecordsRecipeBatchItem[];
}

export interface RecordsRecipeBatchRetry {
  batch_id: string;
  record_id: string;
  expected_attempt: number;
}
