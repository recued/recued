import {
  isTaskChecklistStepId, RpcError, TASK_CHECKLIST_LABEL_MAX, TASK_CHECKLIST_STEP_MAX, taskChecklistDefinitions,
  type TaskChecklist, type TaskChecklistEdit, type TaskChecklistStepDefinition,
} from '@recued/contracts';

export const editTaskChecklist = (checklist: TaskChecklist | undefined, edit: TaskChecklistEdit): TaskChecklist | undefined => {
  if (!edit || !Number.isSafeInteger(edit.expected_revision) || edit.expected_revision < 0
    || (edit.apply_to_future !== undefined && edit.apply_to_future !== true)
    || !Array.isArray(edit.steps) || edit.steps.length > TASK_CHECKLIST_STEP_MAX) {
    throw new RpcError('bad_request', `Choose up to ${TASK_CHECKLIST_STEP_MAX} checklist steps.`, 400);
  }
  const ids = new Set<string>();
  const definitions: TaskChecklistStepDefinition[] = edit.steps.map(step => {
    const label = typeof step?.label === 'string' ? step.label.trim() : '';
    if (!isTaskChecklistStepId(step?.id) || ids.has(step.id) || !label || label.length > TASK_CHECKLIST_LABEL_MAX
      || /[\r\n\0]/.test(label)) {
      throw new RpcError('bad_request', `Give every checklist step a label of up to ${TASK_CHECKLIST_LABEL_MAX} characters.`, 400);
    }
    ids.add(step.id);
    return { id: step.id, label };
  });
  const revision = checklist?.revision ?? 0;
  const identical = JSON.stringify(taskChecklistDefinitions(checklist)) === JSON.stringify(definitions);
  if (identical && (edit.expected_revision === revision || edit.expected_revision === revision - 1)) return checklist;
  if (edit.expected_revision !== revision) {
    throw new RpcError('resource_changed', 'The checklist changed. Reopen the task to review the current steps.', 409);
  }
  const checked = new Map(checklist?.steps.map(step => [step.id, step.checked]));
  return { revision: revision + 1, steps: definitions.map(step => ({ ...step, checked: checked.get(step.id) ?? false })) };
};
