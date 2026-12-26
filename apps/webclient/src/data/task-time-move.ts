import {
  RECUED_BUILTIN_SOURCE_ID, type TaskTimeChangeRequest, type TaskTimeMoveReview, type TaskTimeMoveReviewRequest,
  type TaskTimeRef, type TaskTimeSplitReview, type TaskTimeSplitReviewRequest, type TaskTimeView,
  type WorkEntityListRpcRequest, type WorkEntityListRpcResponse,
} from '@recued/contracts';
import { RefPicker, counted } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface TaskTimeMoveCallers {
  list(input: WorkEntityListRpcRequest): Promise<WorkEntityListRpcResponse>;
  review(input: TaskTimeMoveReviewRequest): Promise<TaskTimeMoveReview>;
  splitReview?(input: TaskTimeSplitReviewRequest): Promise<TaskTimeSplitReview>;
}

export const openTaskTimeMove = (doc: Document, options: {
  ref: TaskTimeRef;
  entry: { id: string; edit_revision: string };
  calls: TaskTimeMoveCallers;
  split?: { minutes: number; review(input: TaskTimeSplitReviewRequest): Promise<TaskTimeSplitReview> };
  save(input: TaskTimeChangeRequest): Promise<TaskTimeView>;
  signal: AbortSignal;
}): Promise<TaskTimeView | null> => {
  const { split } = options;
  const ui = createFilePickerDialog<TaskTimeView>(doc, split ? 'Split time entry' : 'Move time entry', options.signal);
  const fieldset = doc.createElement('fieldset');
  fieldset.style.cssText = 'border:0; padding:4px; margin:0; min-width:0';
  const config: RefPicker.RefPickerRenderConfig = {
    pickerId: 'task-time-destination', ariaLabel: 'Destination task',
    placeholder: 'Search Recued tasks', emptyText: 'No matching Recued tasks.',
  };
  fieldset.innerHTML = RefPicker.renderRefPicker(RefPicker.initialRefPickerState(null), config);
  const amount = split ? doc.createElement('input') : undefined;
  if (amount && split) {
    amount.type = 'number';
    amount.min = '1';
    amount.max = String(split.minutes - 1);
    amount.step = '1';
    amount.required = true;
    const label = doc.createElement('label');
    label.append('Minutes to move', amount);
    const saved = doc.createElement('p');
    saved.textContent = `${counted(split.minutes, 'minute')} saved`;
    fieldset.prepend(saved, label);
  }
  const results = fieldset.querySelector<HTMLElement>('[data-ref-picker-results]');
  if (results) results.style.cssText = 'position:static; max-height:none; overflow:visible';
  // Keep the footer in place when the results open or close.
  ui.body.parentElement!.style.height = 'min(480px, 80dvh)';
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const details = doc.createElement('dl');
  details.setAttribute('aria-label', split ? 'Split preview' : 'Move preview');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1;
  error.hidden = true;
  const reviewAgain = doc.createElement('button');
  reviewAgain.type = 'button';
  reviewAgain.textContent = 'Review again';
  reviewAgain.hidden = true;
  const confirm = doc.createElement('button');
  confirm.type = 'button';
  confirm.textContent = split ? 'Split time' : 'Move entry';
  confirm.disabled = true;
  ui.body.append(fieldset, status, details, error, reviewAgain);

  let generation = 0;
  let reviewed: { input: TaskTimeMoveReviewRequest; preview: TaskTimeMoveReview; destinationMinutes?: number } | undefined;
  let request: Extract<TaskTimeChangeRequest, { action: 'move' | 'split' }> | undefined;
  let saving = false;
  let retry = false;
  const updateConfirm = () => {
    const disabled = saving || !reviewed || (!retry && (picker.getQuery() !== picker.getValue()?.label
      || !!amount && amount.valueAsNumber !== reviewed.destinationMinutes));
    if (confirm.disabled !== disabled) confirm.disabled = disabled;
  };
  const update = () => {
    fieldset.disabled = saving || retry;
    ui.cancel.disabled = saving;
    updateConfirm();
    confirm.textContent = split ? (saving ? 'Splitting…' : retry ? 'Retry split' : 'Split time')
      : (saving ? 'Moving…' : retry ? 'Retry move' : 'Move entry');
  };
  const message = (text: string) => { error.textContent = text; error.hidden = false; error.focus(); };
  const summary = (side: TaskTimeMoveReview['source']): string =>
    `${side.task_title || 'Untitled task'} · ${side.project_title ?? 'No project'}`;

  const review = async (destination: RefPicker.RefPickerSelection | null) => {
    if (saving || retry) return;
    const sequence = ++generation;
    reviewed = undefined;
    request = undefined;
    error.hidden = reviewAgain.hidden = true;
    details.replaceChildren();
    status.textContent = '';
    update();
    if (!destination || amount && !amount.validity.valid) return;
    status.textContent = split ? 'Preparing split…' : 'Preparing move…';
    const input = { ...options.ref, entry_id: options.entry.id,
      entry_revision: options.entry.edit_revision, destination_task_id: destination.id };
    try {
      const breakdown = split
        ? await split.review({ ...input, destination_minutes: amount!.valueAsNumber })
        : undefined;
      const preview = breakdown ?? await options.calls.review(input);
      if (!ui.alive() || sequence !== generation) return;
      reviewed = { input, preview, ...(breakdown ? { destinationMinutes: breakdown.destination_minutes } : {}) };
      const { entry } = preview;
      const fields: Array<[string, string]> = breakdown ? [
        ['Stays on', `${breakdown.source_minutes} min · ${summary(preview.source)}`],
        ['Moves to', `${breakdown.destination_minutes} min · ${summary(preview.destination)}`],
      ] : [
        ['From', summary(preview.source)], ['To', summary(preview.destination)],
      ];
      fields.push(['Time worked', `${entry.minutes} min · ${entry.worked_on} · ${entry.billable ? 'Billable' : 'Non-billable'}`],
        ['Billing engagement', preview.engagement]);
      if (entry.description) fields.push(['Description', entry.description]);
      for (const [label, value] of fields) {
        const term = doc.createElement('dt');
        term.textContent = label;
        const description = doc.createElement('dd');
        description.textContent = value;
        details.append(term, description);
      }
      status.textContent = '';
      update();
    } catch (cause) {
      if (!ui.alive() || sequence !== generation) return;
      status.textContent = '';
      reviewAgain.hidden = false;
      message(classifyRpcError(cause).copy);
    }
  };

  const picker = RefPicker.wireRefPicker(fieldset, {
    config, initialValue: null,
    search: async query => {
      try {
        const source_id = RECUED_BUILTIN_SOURCE_ID('task');
        const { entities, total } = await options.calls.list({
          kind: 'task', source_id, sync_states: ['live'], search: query.trim(), limit: 20,
        });
        const choices = entities.flatMap(task => task._kind === 'task' && task.source_id === source_id
          && task.id !== options.ref.task_id && task.deleted_at == null && task.sync_state === 'live' && !task.pending_write
          ? [{ id: task.id, label: task.title.trim() || 'Untitled task', ...(task.done ? { sublabel: 'Completed' } : {}) }] : []);
        return { options: choices, truncated: total > entities.length };
      } catch (cause) {
        return { options: [], retryableError: classifyRpcError(cause).copy };
      }
    },
    onChange: choice => { void review(choice); },
  });
  amount?.addEventListener('input', () => {
    void review(picker.getQuery() === picker.getValue()?.label ? picker.getValue() : null);
  });
  fieldset.addEventListener('input', updateConfirm);
  fieldset.addEventListener('focusout', updateConfirm);
  fieldset.addEventListener('keydown', event => {
    if (event.key === 'Escape') queueMicrotask(() => { if (ui.alive()) updateConfirm(); });
  }, true);
  reviewAgain.addEventListener('click', () => { void review(picker.getValue()); });
  confirm.addEventListener('click', async () => {
    if (confirm.disabled || !reviewed || !ui.alive()) return;
    if (!request) {
      const base = { ...reviewed.input, review_revision: reviewed.preview.revision, request_id: doc.defaultView!.crypto.randomUUID() };
      request = reviewed.destinationMinutes === undefined ? { ...base, action: 'move' }
        : { ...base, action: 'split', destination_minutes: reviewed.destinationMinutes };
    }
    saving = true;
    error.hidden = reviewAgain.hidden = true;
    update();
    try {
      const saved = await options.save(request);
      if (ui.alive()) ui.close(saved);
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      retry = failure.connectionCaused;
      if (failure.code === 'resource_changed' || failure.code === 'records_conflict') {
        reviewed = undefined;
        details.replaceChildren();
        reviewAgain.hidden = false;
      }
      message(retry ? `${failure.copy} Retry to check the same ${split ? 'split' : 'move'}.` : failure.copy);
    } finally {
      saving = false;
      if (ui.alive()) update();
    }
  });
  ui.show();
  ui.actions.append(confirm);
  if (ui.alive()) (amount ?? fieldset.querySelector<HTMLInputElement>('[data-ref-picker-input]'))?.focus();
  return ui.result.finally(() => picker.destroy());
};
