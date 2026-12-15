import { dueDayIso } from './due-day.js';
import type { TaskCompletionEvidenceInput } from './task-completion-evidence.js';

export const RECEPTION_TASK_HANDOFF_PATH = '/reception/task-handoff';
export const TASK_HANDOFF_LIFETIME_MS = 7 * 86_400_000;
export const TASK_HANDOFF_NOTE_MAX = 800;
export const TASK_HANDOFF_BATCH_MAX = 20;

export const taskHandoffDueText = (at: number | null): string => {
  if (at === null) return 'No due date';
  const day = dueDayIso(at);
  return new Intl.DateTimeFormat('en', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
    ...(day ? {} : { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
  }).format(day ? new Date(`${day}T12:00:00Z`) : at);
};

export type TaskHandoffState = 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired' | 'changed';

export interface TaskHandoffCompletionReport {
  note: string;
  reported_at: number;
}

export type TaskHandoffCompletionReview = Pick<TaskCompletionEvidenceInput, 'task_created_at' | 'expected_updated_at'>;

export type TaskHandoffCompletion =
  | { state: 'awaiting'; handoff_id: string; contact_name: string | null; expires_at: number }
  | ({ state: 'reported'; handoff_id: string; contact_name: string | null;
      review?: TaskHandoffCompletionReview } & TaskHandoffCompletionReport);

export interface TaskHandoffReceipt {
  handoff_id: string;
  contact_id: string;
  contact_name: string | null;
  state: TaskHandoffState;
  created_at: number;
  expires_at: number;
  closed_at: number | null;
  completion_report?: TaskHandoffCompletionReport;
}

export interface TaskHandoffView {
  task_id: string;
  preview: { title: string; due_at: number | null; revision: string } | null;
  active: (TaskHandoffReceipt & { response_url: string | null }) | null;
  completion?: TaskHandoffCompletion;
  shared?: TaskHandoffBatch;
  history: TaskHandoffReceipt[];
}

export interface TaskHandoffCreateRequest {
  task_id: string;
  contact_id: string;
  expected_revision: string;
  request_id: string;
  note?: string;
}

export interface TaskHandoffBatchReviewRequest {
  task_ids: string[];
}

export type TaskHandoffBatchReviewRow = { task_id: string } & (
  | { title: string; due_at: number | null; expected_revision: string }
  | { unavailable: string }
);

export interface TaskHandoffBatchReview {
  tasks: TaskHandoffBatchReviewRow[];
}

export interface TaskHandoffBatchCreateRequest {
  tasks: Array<{ task_id: string; expected_revision: string }>;
  contact_id: string;
  request_id: string;
  note?: string;
}

export interface TaskHandoffBatch {
  batch_id: string;
  task_count: number;
  expires_at: number;
  response_url: string | null;
}
