import { CONNECTION_SOURCE_ID } from './source-primitive.js';
import type { Task, WorkEntityPendingWrite } from './work-entities.js';

export interface TaskPendingTitleReviewRequest {
  task_id: string;
}

export interface TaskPendingTitleReview {
  recued_title: string;
  todoist_title: string;
  expected_revision: string;
}

export interface TaskPendingTitleUseSourceRequest extends TaskPendingTitleReviewRequest {
  expected_revision: string;
}

/** This first review handles a title-only update on a mirrored Todoist task. */
export const isPendingTodoistTaskTitle = (task: Task): task is Task & {
  connection_id: string;
  source_record_id: string;
  pending_write: WorkEntityPendingWrite;
} => {
  const pending = task.pending_write;
  return Boolean(task.connection_id && task.source_record_id && task.deleted_at == null
    && task.source_id === CONNECTION_SOURCE_ID('todoist', task.connection_id, 'task')
    && (task.sync_state === 'live' || task.sync_state === 'stale_unreachable')
    && pending?.operation === 'update' && (pending.state === 'pending' || pending.state === 'awaiting_verify')
    && Array.isArray(pending.dirty_fields) && pending.dirty_fields.length === 1 && pending.dirty_fields[0] === 'title');
};
