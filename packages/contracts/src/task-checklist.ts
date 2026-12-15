import type { Task } from './work-entities.js';

export const TASK_CHECKLIST_STEP_MAX = 30;
export const TASK_CHECKLIST_LABEL_MAX = 200;

export interface TaskChecklistStepDefinition {
  id: string;
  label: string;
}

export interface TaskChecklistStep extends TaskChecklistStepDefinition {
  checked: boolean;
}

export interface TaskChecklist {
  /** Changes when the ordered step definitions change. */
  revision: number;
  steps: readonly TaskChecklistStep[];
}

export interface TaskChecklistEdit {
  expected_revision: number;
  steps: readonly TaskChecklistStepDefinition[];
  /** Update the repeat template from the current occurrence. */
  apply_to_future?: true;
}

export interface TaskChecklistSetCheckedRequest {
  id: string;
  step_id: string;
  checked: boolean;
}

export interface TaskChecklistSetCheckedResponse {
  entity: Task & { _kind: 'task' };
}

export const isTaskChecklistStepId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

export const taskChecklistDefinitions = (checklist: TaskChecklist | undefined): TaskChecklistStepDefinition[] =>
  checklist?.steps.map(({ id, label }) => ({ id, label })) ?? [];
