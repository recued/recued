export const TASK_DATE_BATCH_LIMIT = 100;

export interface TaskDateBatchWriteRequest {
  readonly batch_id: string;
  readonly task_id: string;
  readonly task_created_at: number;
  readonly expected_due_at: number | null;
  readonly due_at: number | null;
}

export interface TaskDateBatchReviewRequest {
  readonly batch_id?: string;
}

export interface TaskDateBatchRow {
  readonly task_id: string;
  readonly title: string | null;
  readonly previous_due_at: number | null;
  readonly saved_due_at: number | null;
  readonly current_due_at: number | null;
  readonly restore_event_deadline: boolean;
  readonly status: 'restorable' | 'changed' | 'unavailable' | 'restored';
}

export interface TaskDateBatchReview {
  readonly batch_id: string;
  readonly saved_at: number;
  readonly revision: string;
  readonly rows: ReadonlyArray<TaskDateBatchRow>;
}

export interface TaskDateBatchUndoRequest {
  readonly batch_id: string;
  readonly revision: string;
  readonly task_ids: ReadonlyArray<string>;
}

export interface TaskDateBatchUndoResult {
  readonly review: TaskDateBatchReview;
  readonly restored: number;
}
