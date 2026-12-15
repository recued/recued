import type { RecipeBatchItemState } from './records-recipe-batch.js';

export const FORM_RESPONSE_BATCH_MAX = 25;

export interface FormResponseBatchSelection {
  submission_ids: string[];
}

export interface FormResponseBatchChoice {
  recipe_id: string;
  name: string;
  revision: string;
  missing_settings: string[];
}

export interface FormResponseBatchPreview {
  selection_revision: string;
  recipes: FormResponseBatchChoice[];
}

export interface FormResponseBatchStart extends FormResponseBatchSelection {
  request_id: string;
  selection_revision: string;
  recipe_id: string;
  recipe_revision: string;
}

export type FormResponseBatchItemState = RecipeBatchItemState;

export interface FormResponseBatchItem {
  submission_id: string;
  state: FormResponseBatchItemState;
  attempt: number;
  run_id?: string;
  detail?: string;
}

export interface FormResponseBatch {
  batch_id: string;
  form_definition_id: string;
  recipe_id: string;
  recipe_name: string;
  created_at: number;
  items: FormResponseBatchItem[];
}

export interface FormResponseBatchRetry {
  batch_id: string;
  submission_id: string;
  expected_attempt: number;
}
