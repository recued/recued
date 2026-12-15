import {
  calendarDayMs, calendarWallClockCandidates, calendarWallClockValue, dueDayIso, timedDueMs,
  SCHEDULE_REPEAT_CHOICES, type TaskRepeatChangeRequest, type TaskRepeatChangeResult,
  type TaskRepeatCompletionUndoPreview, type TaskRepeatReschedulePreview, type TaskRepeatSnapshot,
} from '@recued/contracts';
import { escapeHtml as e, taskDeadlineLabel } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

const statusLabel = { open: 'Open', completed: 'Completed', skipped: 'Skipped', removed: 'Deleted' } as const;

const formatRepeatDue = (timeZone: string) => {
  const day = { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' } as const;
  const dateFormatter = new Intl.DateTimeFormat(undefined, { ...day, timeZone: 'UTC' });
  const timeFormatter = new Intl.DateTimeFormat(undefined, { ...day, timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return (due: number) => (dueDayIso(due) ? dateFormatter : timeFormatter).format(due);
};

export const renderTaskRepeat = (repeat: TaskRepeatSnapshot, canManage: boolean, busy: boolean): string => {
  const frequency = SCHEDULE_REPEAT_CHOICES.find(([value]) => value === repeat.frequency)?.[1];
  const mode = repeat.mode === 'on_schedule' ? 'On schedule' : 'After completion or skip';
  const disabled = busy ? ' aria-disabled="true"' : '';
  const actions = canManage ? `
    <div class="work-entity-task-repeat-actions">
      ${repeat.can_reschedule ? `<button type="button" class="work-entity-dialog-cancel" data-action="task-repeat-reschedule" data-task-focus="repeat-reschedule"${disabled}>Reschedule this and following</button>` : ''}
      ${repeat.can_review_completion_undo ? `<button type="button" class="work-entity-dialog-cancel" data-action="task-repeat-undo-completion" data-task-focus="repeat-undo-completion"${disabled}>Undo completion</button>` : ''}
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

export const openTaskRepeatReschedule = (
  doc: Document, repeat: TaskRepeatSnapshot,
  change: (args: TaskRepeatChangeRequest) => Promise<TaskRepeatChangeResult>, signal?: AbortSignal,
) => {
  const ui = createFilePickerDialog<TaskRepeatChangeResult>(doc, 'Reschedule this and following', signal);
  const { occurrence, time_zone } = repeat;
  const original = occurrence.due_at ?? occurrence.scheduled_due_at;
  const day = dueDayIso(original);
  const wallClock = day ?? calendarWallClockValue(original, time_zone);
  const zone = doc.createElement('p');
  zone.textContent = `Repeat time zone · ${time_zone.replaceAll('_', ' ')}`;
  const form = doc.createElement('form');
  form.id = 'task-repeat-reschedule-form';
  form.className = 'file-options';
  const field = (type: 'date' | 'time', name: string, value: string) => {
    const input = doc.createElement('input');
    input.type = type;
    input.value = value;
    const label = doc.createElement('label');
    label.append(name, input);
    form.append(label);
    return input;
  };
  const date = field('date', 'Due date', wallClock.slice(0, 10));
  date.required = true;
  const time = field('time', 'Time (optional)', wallClock.slice(11));
  const preview = doc.createElement('div');
  preview.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1;
  error.hidden = true;
  const submit = doc.createElement('button');
  submit.type = 'submit';
  submit.setAttribute('form', form.id);
  ui.body.append(zone, form, preview, error);
  ui.actions.append(submit);

  const formatDue = formatRepeatDue(time_zone);
  let reviewed: TaskRepeatReschedulePreview | undefined;
  let busy = false;
  const paint = () => {
    date.disabled = time.disabled = busy;
    ui.cancel.disabled = busy && reviewed !== undefined;
    submit.setAttribute('aria-disabled', String(busy));
    submit.textContent = reviewed ? (busy ? 'Rescheduling…' : 'Reschedule') : (busy ? 'Checking…' : 'Preview schedule');
    preview.textContent = reviewed
      ? `This occurrence · ${formatDue(reviewed.due_at)}. Next due · ${formatDue(reviewed.next_due_at)}.`
      : '';
  };
  form.addEventListener('input', () => {
    reviewed = undefined;
    error.hidden = true;
    paint();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error.hidden = true;
    try {
      const candidates = time.value ? calendarWallClockCandidates(`${date.value}T${time.value}`, time_zone) : [];
      const instant = candidates.find(candidate => timedDueMs(candidate) === original) ?? candidates[0];
      const due = time.value
        ? (instant === undefined ? null : timedDueMs(instant))
        : calendarDayMs(date.value);
      if (due === null) throw new Error('Choose a date and time that exists in the repeat time zone.');
      if (reviewed?.due_at !== due) reviewed = undefined;
      const confirmation = reviewed;
      paint();
      const result = await change({
        id: occurrence.task_id, action: 'reschedule', expected_revision: repeat.revision,
        expected_due_at: occurrence.due_at, due_at: due,
        ...(confirmation ? { expected_next_due_at: confirmation.next_due_at } : {}),
      });
      if (!ui.alive()) return;
      if (confirmation) {
        if (result.reschedule_preview || result.entity.due_at !== due
          || result.entity.repeat_series?.occurrence.scheduled_due_at !== due) {
          throw new Error('The server did not confirm the new schedule. Reopen the task to check its due date.');
        }
        ui.close(result);
        return;
      }
      if (result.reschedule_preview?.due_at !== due || !Number.isFinite(result.reschedule_preview.next_due_at)) {
        throw new Error('The server did not return a schedule preview. Try again.');
      }
      reviewed = result.reschedule_preview;
    } catch (cause) {
      if (ui.alive()) {
        reviewed = undefined;
        error.textContent = humanizeRpcError(cause);
        error.hidden = false;
        error.focus();
      }
    } finally {
      busy = false;
      if (ui.alive()) paint();
    }
  });
  paint();
  ui.show();
  if (ui.alive()) date.focus();
  return ui.result;
};

export const openTaskRepeatCompletionUndo = (
  doc: Document, repeat: TaskRepeatSnapshot,
  change: (args: TaskRepeatChangeRequest) => Promise<TaskRepeatChangeResult>, signal?: AbortSignal,
) => {
  const ui = createFilePickerDialog<TaskRepeatChangeResult>(doc, 'Undo completion', signal);
  const request = { id: repeat.occurrence.task_id, action: 'undo_completion', expected_revision: repeat.revision } as const;
  const formatDue = formatRepeatDue(repeat.time_zone);
  const formatDate = (due: number | null) => due === null ? 'No due date' : formatDue(due);
  const details = doc.createElement('div');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const nextLink = doc.createElement('a');
  nextLink.textContent = 'Open next task';
  nextLink.hidden = true;
  nextLink.addEventListener('click', event => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const href = nextLink.getAttribute('href');
    ui.close();
    if (href && doc.defaultView) doc.defaultView.location.hash = href;
  });
  const action = doc.createElement('button');
  action.type = 'button';
  let busy = false;
  let reviewRevision: string | undefined;
  let blocked = false;
  let retry = false;
  const paint = () => {
    action.disabled = busy;
    action.hidden = blocked && !busy;
    action.textContent = busy ? (reviewRevision ? 'Undoing…' : 'Reviewing…')
      : reviewRevision ? (retry ? 'Retry undo' : 'Undo completion') : 'Review again';
    ui.cancel.disabled = busy && reviewRevision !== undefined;
  };
  const showPreview = (view: TaskRepeatCompletionUndoPreview) => {
    const dates = doc.createElement('dl');
    for (const [label, due] of [['Completed task due date', view.due_at], ['Next task due date', view.next.due_at]] as const) {
      const term = doc.createElement('dt'), date = doc.createElement('dd');
      term.textContent = label;
      date.textContent = formatDate(due);
      dates.append(term, date);
    }
    details.replaceChildren(dates);
    blocked = 'blocked_reason' in view;
    reviewRevision = 'review_revision' in view ? view.review_revision : undefined;
    retry = false;
    nextLink.href = serializeShellRoute('data', 'task', view.next.task_id);
    nextLink.hidden = !blocked;
    status.textContent = 'blocked_reason' in view ? view.blocked_reason
      : 'Undo reopens the completed task and withdraws the next occurrence.';
    status.focus();
  };
  const act = async () => {
    if (busy || blocked || !ui.alive()) return;
    busy = true;
    status.textContent = reviewRevision ? 'Undoing completion…' : 'Checking the repeat schedule…';
    paint();
    try {
      const result = await change({ ...request, ...(reviewRevision ? { review_revision: reviewRevision } : {}) });
      if (!ui.alive()) return;
      if (reviewRevision) {
        if (result.undo_preview || result.entity.done || result.entity.repeat_series?.head_task_id !== request.id)
          throw new Error('The server did not confirm the undo. Reopen the task to check its current status.');
        ui.close(result);
      } else {
        if (!result.undo_preview) throw new Error('The server did not return an undo preview. Review the schedule again.');
        showPreview(result.undo_preview);
      }
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      if (reviewRevision && failure.code === 'resource_changed') {
        reviewRevision = undefined;
        nextLink.hidden = false;
      }
      retry = reviewRevision !== undefined && failure.connectionCaused;
      status.textContent = failure.copy;
      status.focus();
    } finally {
      busy = false;
      if (ui.alive()) paint();
    }
  };
  action.addEventListener('click', () => { void act(); });
  ui.body.append(details, status, nextLink);
  ui.actions.append(action);
  action.disabled = true;
  ui.show();
  void act();
  return ui.result;
};
