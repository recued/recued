import {
  RECUED_BUILTIN_SOURCE_ID, TASK_COMPLETION_NOTE_MAX, sameReminderMailReference,
  type ReminderMailReference, type Task, type TaskMailUpdateRequest, type TaskMailUpdateResult,
  type WorkEntityListRpcRequest, type WorkEntityListRpcResponse,
} from '@recued/contracts';
import { RefPicker } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export type TaskMailUpdateCaller = (input: TaskMailUpdateRequest) => Promise<TaskMailUpdateResult>;
type TaskChoice = Pick<Task, 'id' | 'created_at' | 'title'>;

export const openTaskMailUpdate = (doc: Document, email: ReminderMailReference, subject: string, opts: {
  list(input: WorkEntityListRpcRequest): Promise<WorkEntityListRpcResponse>;
  add: TaskMailUpdateCaller;
  signal: AbortSignal;
}): Promise<string | null> => {
  const ui = createFilePickerDialog<string>(doc, 'Add task update', opts.signal);
  const source = doc.createElement('p'); source.textContent = subject.trim() || '(No subject)';
  const pickHost = doc.createElement('div');
  const pickConfig = { pickerId: 'mail-task-update', ariaLabel: 'Find a Recued task', placeholder: 'Search your Recued tasks' };
  pickHost.innerHTML = RefPicker.renderRefPicker(RefPicker.initialRefPickerState(null), pickConfig);
  const label = doc.createElement('label'); label.textContent = 'Progress update'; label.className = 'task-mail-update-note';
  const note = doc.createElement('textarea'); note.required = true; note.maxLength = TASK_COMPLETION_NOTE_MAX; note.rows = 4;
  label.append(note);
  const status = doc.createElement('p'); status.setAttribute('role', 'status'); status.hidden = true;
  const error = doc.createElement('p'); error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;
  const styles = doc.createElement('style');
  styles.textContent = `[data-chat-file-picker] .task-mail-update-note {display:grid;margin-top:12px}
    [data-chat-file-picker] .task-mail-update-note textarea {width:100%;box-sizing:border-box;padding:8px;font:inherit;
      color:var(--fg,#222);background:var(--surface,#fff);border:1px solid var(--border,#888);border-radius:6px;resize:vertical}`;
  const save = doc.createElement('button'); save.type = 'button'; save.textContent = 'Save update';
  const choices = new Map<string, TaskChoice>();
  const source_id = RECUED_BUILTIN_SOURCE_ID('task');
  let selected: TaskChoice | undefined;
  let pending: TaskMailUpdateRequest | undefined;
  let saving = false;
  const paint = () => {
    const locked = saving || pending !== undefined;
    save.disabled = saving || !pending && (!selected || !note.value.trim());
    save.textContent = saving ? 'Saving…' : pending ? 'Retry save' : 'Save update';
    note.disabled = pickHost.inert = locked;
    ui.cancel.disabled = saving;
  };
  const showError = (problem: unknown) => {
    error.hidden = false;
    error.textContent = humanizeRpcError(problem) + (pending ? ' Retry uses the same request.' : '');
    error.focus();
  };
  const submit = async () => {
    const task = selected;
    if (!task || saving || !ui.alive() || !note.value.trim()) return;
    const input = pending ??= { request_id: crypto.randomUUID(), task_id: task.id, task_created_at: task.created_at, note: note.value.trim(), email };
    saving = true; status.hidden = false; status.textContent = 'Saving task update…'; error.hidden = true; paint();
    try {
      const receipt = await opts.add(input);
      if (!ui.alive()) return;
      if (receipt.task_id !== input.task_id || receipt.task_created_at !== input.task_created_at
        || receipt.entry?.id !== input.request_id || receipt.entry.note !== input.note
        || receipt.entry.email && !sameReminderMailReference(receipt.entry.email.ref, email)) {
        throw new Error('The saved task update could not be confirmed.');
      }
      ui.close(task.title.trim() || 'Untitled task');
    } catch (failure) {
      if (!ui.alive()) return;
      const code = classifyRpcError(failure).code;
      if (['bad_request', 'conflict', 'resource_changed', 'not_found', 'unauthorized', 'forbidden', 'not_configured', 'unknown_method'].includes(code ?? '')) {
        pending = undefined;
        if (code === 'resource_changed' || code === 'not_found') {
          picker.setValue(null);
          selected = undefined;
        }
      }
      showError(failure);
    } finally {
      saving = false;
      if (ui.alive()) { status.hidden = true; paint(); }
    }
  };
  ui.body.append(source, pickHost, styles, label, status, error);
  ui.show(); ui.actions.append(save); paint();
  const picker = RefPicker.wireRefPicker(pickHost, {
    config: pickConfig, initialValue: null, search: async query => {
      if (!query.trim()) return { options: [] };
      try {
        const result = await opts.list({ kind: 'task', source_id, sync_states: ['live'], search: query.trim().slice(0, 200), limit: 20 });
        if (!ui.alive()) return { options: [] };
        if (!Array.isArray(result.entities) || result.entities.length > 20 || typeof result.total !== 'number') {
          throw new Error('The matching tasks could not be confirmed.');
        }
        const options = result.entities.flatMap(row => {
          if (row._kind !== 'task' || row.source_id !== source_id || row.sync_state !== 'live' || row.deleted_at != null
            || row.pending_write || typeof row.id !== 'string' || !Number.isSafeInteger(row.created_at)) return [];
          const id = JSON.stringify([row.id, row.created_at]);
          choices.set(id, { id: row.id, created_at: row.created_at, title: row.title });
          return [{ id, label: row.title.trim() || 'Untitled task', sublabel: row.done ? 'Completed' : 'Open' }];
        });
        return { options, truncated: result.total > result.entities.length };
      } catch (cause) { return { options: [], retryableError: humanizeRpcError(cause) }; }
    },
    onChange: value => { selected = value ? choices.get(value.id) : undefined; error.hidden = true; paint(); },
  });
  note.addEventListener('input', () => { error.hidden = true; paint(); });
  save.addEventListener('click', () => { void submit(); });
  if (ui.alive()) pickHost.querySelector<HTMLInputElement>('[data-ref-picker-input]')?.focus();
  return ui.result.finally(() => picker.destroy());
};
