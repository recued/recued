import type {
  TaskDateBatchReview, TaskDateBatchReviewRequest, TaskDateBatchRow, TaskDateBatchUndoRequest,
  TaskDateBatchUndoResult, TaskDateBatchWriteRequest, WorkEntityUpsertRpcResponse,
} from '@recued/contracts';
import { e, taskDeadlineLabel, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface TaskDateBatchCallers {
  write(args: TaskDateBatchWriteRequest): Promise<WorkEntityUpsertRpcResponse>;
  review(args: TaskDateBatchReviewRequest): Promise<TaskDateBatchReview | null>;
  undo(args: TaskDateBatchUndoRequest): Promise<TaskDateBatchUndoResult>;
}

const deadline = (due: number | null): string => due === null || Number.isFinite(new Date(due).getTime())
  ? taskDeadlineLabel({ due_at: due ?? undefined }) : 'Invalid due date';
const rowState: Record<TaskDateBatchRow['status'], string> = {
  restorable: '', changed: 'Deadline changed after this batch.',
  unavailable: 'Task is unavailable for a date change.', restored: 'Date restored.',
};

export const openTaskDateBatchUndo = (opts: {
  doc: Document;
  callers: TaskDateBatchCallers;
  batchId: string;
  applied(review: TaskDateBatchReview): void;
}) => {
  const ui = createFilePickerDialog<void>(opts.doc, 'Undo date changes');
  ui.body.innerHTML = `<style>
    .task-date-undo-rows { list-style:none; padding:0; margin:0; }
    .task-date-undo-rows li { padding:10px 0; border-top:1px solid var(--border); }
    .task-date-undo-rows li p { margin:4px 0; }
    .task-date-undo-rows label { min-height:32px; }
  </style>
    <p data-batch-date></p>
    <p role="status" tabindex="-1"></p>
    <p role="alert" hidden></p>
    <button type="button" data-reload hidden>Reload date changes</button>
    <ul class="task-date-undo-rows" aria-label="Task date changes"></ul>`;
  const when = ui.body.querySelector<HTMLElement>('[data-batch-date]')!;
  const status = ui.body.querySelector<HTMLElement>('[role=status]')!;
  const alert = ui.body.querySelector<HTMLElement>('[role=alert]')!;
  const reload = ui.body.querySelector<HTMLButtonElement>('[data-reload]')!;
  const rows = ui.body.querySelector<HTMLUListElement>('ul')!;
  const apply = opts.doc.createElement('button');
  apply.type = 'button';
  apply.className = 'data-button data-button--primary';
  let review: TaskDateBatchReview | null = null;
  let reading = false;
  let writing: Promise<void> | null = null;
  let needsReload = false;

  const selected = () => Array.from(rows.querySelectorAll<HTMLInputElement>('input:checked'), input => input.value);
  const controls = () => {
    const busy = reading || writing !== null;
    const count = selected().length;
    apply.disabled = busy || needsReload || !review || count === 0;
    apply.textContent = writing ? 'Restoring…' : count ? `Restore ${count} due ${count === 1 ? 'date' : 'dates'}` : 'Restore selected dates';
    ui.cancel.disabled = writing !== null;
    reload.hidden = !needsReload;
    reload.disabled = busy;
    for (const input of rows.querySelectorAll<HTMLInputElement>('input')) input.disabled = busy || needsReload;
  };
  const renderReview = (next: TaskDateBatchReview, keepSelected?: ReadonlySet<string>) => {
    review = next;
    const restoreCount = next.rows.filter(row => row.status === 'restorable').length;
    when.textContent = `Date changes saved ${formatClientDateTime(next.saved_at)}`;
    rows.innerHTML = next.rows.map(row => {
      const title = e(row.title ?? row.task_id);
      const canRestore = row.status === 'restorable';
      const description = row.restore_event_deadline && canRestore ? '<p>Restores the link to the calendar event.</p>' : '';
      return `<li>
        ${canRestore ? `<label><input type="checkbox" value="${e(row.task_id)}"${!keepSelected || keepSelected.has(row.task_id) ? ' checked' : ''}> <strong>${title}</strong></label>`
          : `<strong>${title}</strong><p>${rowState[row.status]}</p>`}
        <p>Previous ${e(deadline(row.previous_due_at))} · Current ${e(row.title === null ? 'Unavailable' : deadline(row.current_due_at))}</p>${description}
      </li>`;
    }).join('');
    status.textContent = restoreCount ? 'Select the deadlines to restore.' : 'There are no deadlines to restore from this batch.';
  };
  const showError = (error: unknown) => {
    needsReload = true;
    alert.hidden = false;
    alert.textContent = humanizeRpcError(error);
    status.textContent = '';
  };
  const read = async () => {
    if (reading || writing || !ui.alive()) return;
    const keepSelected = review ? new Set(selected()) : undefined;
    const retryFocused = opts.doc.activeElement === reload;
    reading = true;
    alert.hidden = true;
    status.textContent = 'Checking current deadlines…';
    controls();
    try {
      const fresh = await opts.callers.review({ batch_id: opts.batchId });
      if (!ui.alive()) return;
      if (!fresh || fresh.batch_id !== opts.batchId) throw new Error('This date change receipt is unavailable.');
      needsReload = false;
      renderReview(fresh, keepSelected);
    } catch (error) {
      if (ui.alive()) showError(error);
    } finally {
      reading = false;
      if (ui.alive()) {
        controls();
        if (retryFocused && reload.hidden
          && (opts.doc.activeElement === reload || opts.doc.activeElement === opts.doc.body)) status.focus();
      }
    }
  };
  rows.addEventListener('change', controls);
  reload.addEventListener('click', () => void read());
  apply.addEventListener('click', () => {
    if (apply.disabled || !review) return;
    const args = { batch_id: opts.batchId, revision: review.revision, task_ids: selected() };
    alert.hidden = true;
    writing = (async () => {
      try {
        const result = await Promise.resolve().then(() => opts.callers.undo(args));
        if (!ui.alive()) return;
        if (result.review.batch_id !== opts.batchId) throw new Error('Recued could not confirm the restored deadlines.');
        renderReview(result.review, new Set(args.task_ids));
        status.textContent = `Restored ${result.restored} due ${result.restored === 1 ? 'date' : 'dates'}.`;
        ui.cancel.textContent = 'Done';
        opts.applied(result.review);
      } catch (error) {
        if (ui.alive()) showError(error);
      } finally {
        writing = null;
        if (ui.alive()) { controls(); (needsReload ? reload : status).focus(); }
      }
    })();
    controls();
  });
  ui.show();
  ui.actions.append(apply);
  void read();
  return { result: ui.result, close: ui.close, writing: () => writing };
};
