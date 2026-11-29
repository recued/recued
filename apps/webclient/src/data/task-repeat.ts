import { SCHEDULE_REPEAT_CHOICES, type TaskRepeatSnapshot } from '@recued/contracts';
import { escapeHtml as e, taskDeadlineLabel } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';

const statusLabel = { open: 'Open', completed: 'Completed', skipped: 'Skipped', removed: 'Deleted' } as const;

export const renderTaskRepeat = (repeat: TaskRepeatSnapshot, canManage: boolean, busy: boolean): string => {
  const frequency = SCHEDULE_REPEAT_CHOICES.find(([value]) => value === repeat.frequency)?.[1];
  const mode = repeat.mode === 'on_schedule' ? 'On schedule' : 'After completion or skip';
  const disabled = busy ? ' aria-disabled="true"' : '';
  const actions = canManage ? `
    <div class="work-entity-task-repeat-actions">
      <button type="button" class="work-entity-dialog-cancel" data-action="task-repeat-${repeat.paused ? 'resume' : 'pause'}" data-task-focus="repeat-state"${disabled}>${repeat.paused ? 'Resume repeat' : 'Pause repeat'}</button>
      ${repeat.occurrence.status === 'open' ? `<button type="button" class="work-entity-dialog-cancel" data-action="task-repeat-skip" data-task-focus="repeat-skip"${disabled}>Skip this occurrence</button>` : ''}
    </div>` : '';
  const occurrences = repeat.occurrences.map(occurrence => {
    const date = e(taskDeadlineLabel({ due_at: occurrence.scheduled_due_at }));
    const current = occurrence.task_id === repeat.occurrence.task_id;
    const live = occurrence.status === 'open' || occurrence.status === 'completed';
    const link = live && !current
      ? `<a href="${e(serializeShellRoute('data', 'task', occurrence.task_id))}" data-task-repeat-link="${e(occurrence.task_id)}" data-task-focus="repeat-${e(occurrence.task_id)}">${date}</a>`
      : date;
    const revised = live && occurrence.due_at !== occurrence.scheduled_due_at
      ? ` <small>· ${occurrence.due_at == null ? 'No due date' : `Due ${e(taskDeadlineLabel({ due_at: occurrence.due_at }))}`}</small>` : '';
    return `<li>${link} <small>· ${statusLabel[occurrence.status]}${current ? ' · This occurrence' : ''}</small>${revised}</li>`;
  }).join('');
  return `<details class="work-entity-note-secondary work-entity-task-repeat" data-task-section="repeat">
    <summary>Repeat schedule · ${e(frequency ?? '')}${repeat.paused ? ' · Paused' : ''}</summary>
    <section aria-label="Repeat schedule details">
      <p>${mode} · ${e(repeat.time_zone.replaceAll('_', ' '))}</p>
      ${actions}
      <h3>Recent occurrences</h3>
      <ul>${occurrences}</ul>
    </section>
  </details>`;
};
