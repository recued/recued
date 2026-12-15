export type ProjectWorkHoldAction = 'hold' | 'resume';

export interface ProjectWorkHoldTarget {
  project_id: string;
  project_created_at: number;
  action: ProjectWorkHoldAction;
}

export interface ProjectWorkHoldReviewRequest extends ProjectWorkHoldTarget {
  offset?: number;
}

export interface ProjectWorkHoldReminder {
  id: string;
  text: string;
  at: number;
  outcome: 'held' | 'resumed' | 'elapsed' | 'waiting';
}

export interface ProjectWorkHoldTask {
  id: string;
  title: string;
  due_at?: number;
  reminders: ProjectWorkHoldReminder[];
}

export interface ProjectWorkHoldReview {
  project_title: string;
  revision: string;
  tasks: ProjectWorkHoldTask[];
  task_count: number;
  reminder_count: number;
  elapsed_count: number;
  next_offset?: number;
}

export interface ProjectWorkHoldApplyRequest extends ProjectWorkHoldTarget {
  revision: string;
  request_id: string;
}

export interface ProjectWorkHoldReceipt {
  project_id: string;
  action: ProjectWorkHoldAction;
  task_count: number;
  reminder_count: number;
  elapsed_count: number;
}
