/** Task snapshots for an owner's cross-source duplicate review. */
export interface TaskDuplicateRecord {
  id: string;
  title: string;
  source_label: string;
  assignee?: string;
  due_at?: number;
  done: boolean;
  read_only?: true;
  status: 'current' | 'stale' | 'pending' | 'unavailable';
}

export interface TaskDuplicateReview {
  task: TaskDuplicateRecord;
  other: TaskDuplicateRecord;
  revision: string;
  primary_task_id?: string;
}

interface TaskDuplicatePairRequest {
  task_id: string;
  other_task_id: string;
  revision: string;
}

export type TaskDuplicateChangeRequest = TaskDuplicatePairRequest & (
  | { decision: 'group'; primary_task_id: string }
  | { decision: 'dismiss' | 'separate' }
);
