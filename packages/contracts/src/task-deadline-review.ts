import { isDateOnlyDue, localDayAsDateOnly } from './due-day.js';
import type { TaskRepeatOptions } from './task-repeat.js';
import type { TaskUpdateInput, WorkEntity } from './work-entities.js';

export interface TaskDeadlineReviewRequest {
  task_id: string;
  task_created_at: number;
  expected_due_at: number | null;
  expected_project_id: string | null;
  project_id: string;
  due_at: number;
  /** The same zone the task editor uses to display times. */
  time_zone: string;
}

export interface TaskDeadlineMove {
  task_id: string;
  due_at: number;
}

export interface TaskDeadlineReview {
  revision: string;
  task_title: string;
  dependents: Array<TaskDeadlineMove & { title: string; proposed_due_at: number }>;
}

export interface TaskDeadlineApplyRequest extends TaskDeadlineReviewRequest {
  revision: string;
  moves: TaskDeadlineMove[];
  task_patch: Omit<TaskUpdateInput, 'id' | 'due_at'> & { repeat?: TaskRepeatOptions };
}

export interface TaskDeadlineApplyResult {
  entity: Extract<WorkEntity, { _kind: 'task' }>;
  moved_count: number;
}

export const taskDeadlineDay = (due: number, zone: string): number =>
  isDateOnlyDue(due) ? due : localDayAsDateOnly(due, zone);

// A whole-day deadline and a time on that day can coexist.
export const taskDeadlineBefore = (due: number, other: number, zone: string): boolean =>
  isDateOnlyDue(due) || isDateOnlyDue(other)
    ? taskDeadlineDay(due, zone) < taskDeadlineDay(other, zone)
    : due < other;
