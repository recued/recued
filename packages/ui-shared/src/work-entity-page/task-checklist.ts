import { TASK_CHECKLIST_LABEL_MAX, TASK_CHECKLIST_STEP_MAX, type TaskChecklist } from '@recued/contracts';
import { e } from '../template.js';

export const renderTaskChecklistForm = (value: unknown, future: boolean, busy: boolean, error?: string): string => {
  const field = 'checklist_steps';
  const steps = Array.isArray(value) ? value : [];
  const disabled = busy ? ' disabled' : '';
  return `<section class="form-renderer-row work-entity-task-checklist" data-task-checklist-editor data-form-row="${field}" aria-label="Checklist">
    <h3>Checklist</h3>
    ${future ? '<p class="work-entity-task-date-hint">Step edits here also apply to future occurrences.</p>' : ''}
    <div class="form-renderer-array" data-form-field="${field}" data-form-type="array"${error ? ' aria-invalid="true" aria-describedby="task-checklist-error"' : ''}>
      ${steps.map((step, index) => `<div class="form-renderer-array-item" data-form-array-item="${field}" data-form-array-index="${index}">
        <div class="work-entity-checklist-item" data-form-object-scope="${field}">
          <input type="hidden" data-form-field="id" value="${e(String(step?.id ?? ''))}">
          <input class="form-renderer-input" type="text" data-form-field="label" value="${e(String(step?.label ?? ''))}"
            aria-label="Checklist step ${index + 1}" maxlength="${TASK_CHECKLIST_LABEL_MAX}"${disabled}>
        </div>
        <button type="button" class="form-renderer-array-remove" data-form-array-remove="${field}" data-form-array-index="${index}"
          aria-label="Remove checklist step ${index + 1}"${disabled}>Remove</button>
      </div>`).join('')}
      <button type="button" class="form-renderer-array-add" data-form-array-add="${field}"${busy || steps.length >= TASK_CHECKLIST_STEP_MAX ? ' disabled' : ''}>Add step</button>
    </div>
    ${error ? `<p class="form-renderer-error" id="task-checklist-error" role="alert">${e(error)}</p>` : ''}
  </section>`;
};

export const renderTaskChecklist = (checklist: TaskChecklist | undefined, canChange: boolean): string => {
  if (!checklist?.steps.length) return '';
  const checkedCount = checklist.steps.filter(step => step.checked).length;
  return `<section class="work-entity-task-checklist" aria-label="Checklist" data-task-section="checklist">
    <h3>Checklist</h3>
    <p role="status">${checkedCount} of ${checklist.steps.length} done</p>
    <ul>${checklist.steps.map(step => `<li><label>
      <input type="checkbox" data-task-checklist-step="${e(step.id)}" data-task-focus="checklist-${e(step.id)}"${step.checked ? ' checked' : ''}${canChange ? '' : ' disabled'}>
      <span>${e(step.label)}</span></label></li>`).join('')}</ul>
  </section>`;
};
