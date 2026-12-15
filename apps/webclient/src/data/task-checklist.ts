import {
  isTaskChecklistStepId, TASK_CHECKLIST_LABEL_MAX, TASK_CHECKLIST_STEP_MAX, taskChecklistDefinitions,
  type FormField, type Task, type TaskChecklistEdit, type TaskChecklistStepDefinition,
} from '@recued/contracts';

export const taskChecklistField: FormField = {
  name: 'checklist_steps', label: 'Checklist', type: 'array', item_type: 'object', origin: 'canonical',
  required: false, hidden: false, default: [],
  item_object_fields: [
    { name: 'id', label: 'Step ID', type: 'text', origin: 'canonical', required: true, hidden: true },
    { name: 'label', label: 'Step', type: 'text', origin: 'canonical', required: true, hidden: false, max_length: TASK_CHECKLIST_LABEL_MAX },
  ],
};

export const newTaskChecklistStep = (): TaskChecklistStepDefinition => ({
  id: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''),
  label: '',
});

export const taskChecklistEdit = (value: unknown, task?: Task): TaskChecklistEdit | undefined => {
  const raw = value ?? [];
  if (!Array.isArray(raw) || raw.length > TASK_CHECKLIST_STEP_MAX) {
    throw new Error(`Choose up to ${TASK_CHECKLIST_STEP_MAX} checklist steps.`);
  }
  const steps = raw.map(step => {
    if (!isTaskChecklistStepId(step?.id) || typeof step?.label !== 'string' || !step.label.trim()) {
      throw new Error('Give every checklist step a label.');
    }
    return { id: step.id, label: step.label.trim() };
  });
  if (JSON.stringify(steps) === JSON.stringify(taskChecklistDefinitions(task?.checklist))) return undefined;
  const appliesToFuture = task?.repeat_series && task.repeat_series.head_task_id === task.id;
  return { expected_revision: task?.checklist?.revision ?? 0, steps,
    ...(appliesToFuture ? { apply_to_future: true } : {}) };
};
