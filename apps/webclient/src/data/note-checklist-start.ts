import {
  NOTE_TASK_BATCH_LIMIT, NOTE_TITLE_MAX, type Note, type NoteChecklistItem,
  type NoteChecklistStartRequest, type NoteTaskTrackingResult,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export type NoteChecklistStartCaller = (input: NoteChecklistStartRequest) => Promise<NoteTaskTrackingResult>;
type CopyChoice = { kind: 'full' } | { kind: 'checklist'; saved: NoteTaskTrackingResult };

export const openNoteChecklistCopy = (doc: Document, options: {
  note: Note;
  revision: string;
  steps: readonly NoteChecklistItem[];
  canCreateTasks: boolean;
  start: NoteChecklistStartCaller;
  signal: AbortSignal;
}): Promise<CopyChoice | null> => {
  const ui = createFilePickerDialog<CopyChoice>(doc, 'Duplicate note', options.signal);
  const mode = doc.createElement('fieldset');
  mode.style.minWidth = '0';
  const modeLabel = doc.createElement('legend');
  modeLabel.textContent = 'What to copy';
  const radio = (text: string) => {
    const label = doc.createElement('label');
    const input = doc.createElement('input');
    input.type = 'radio';
    input.name = 'note-copy-mode';
    label.append(input, text);
    mode.append(label);
    return input;
  };
  mode.append(modeLabel);
  const full = radio('Full note');
  const checklist = radio('Start a fresh checklist');
  full.checked = true;

  const preview = doc.createElement('div');
  preview.hidden = true;
  const titleLabel = doc.createElement('label');
  titleLabel.textContent = 'Checklist title';
  const title = doc.createElement('input');
  title.type = 'text';
  title.className = 'data-input';
  title.style.minWidth = '0';
  title.maxLength = NOTE_TITLE_MAX;
  title.required = true;
  title.value = options.note.title?.trim() || 'Checklist';
  titleLabel.append(title);
  const summary = doc.createElement('p');
  summary.textContent = 'Every step starts unchecked.';
  const steps = doc.createElement('fieldset');
  steps.style.minWidth = '0';
  const stepsLabel = doc.createElement('legend');
  stepsLabel.textContent = options.canCreateTasks ? 'Create tasks for selected steps (optional)' : 'Checklist steps';
  steps.append(stepsLabel);
  const boxes = new Map<number, HTMLInputElement>();
  if (options.canCreateTasks) {
    const counts = new Map<string, number>();
    for (const step of options.steps) counts.set(step.text, (counts.get(step.text) ?? 0) + 1);
    for (const step of options.steps) {
      const label = doc.createElement('label');
      const box = doc.createElement('input');
      box.type = 'checkbox';
      const text = counts.get(step.text)! > 1 ? `${step.text} · line ${step.line + 1}` : step.text;
      label.append(box, text);
      steps.append(label);
      boxes.set(step.line, box);
    }
  } else {
    const list = doc.createElement('ol');
    for (const step of options.steps) {
      const item = doc.createElement('li');
      item.textContent = step.text;
      list.append(item);
    }
    steps.append(list);
  }
  preview.append(titleLabel, summary, steps);

  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1;
  error.hidden = true;
  const confirm = doc.createElement('button');
  confirm.type = 'button';
  let writing = false;
  let stale = false;
  let retry = false;
  let request: NoteChecklistStartRequest | undefined;

  const update = () => {
    const selected = [...boxes.values()].filter(box => box.checked).length;
    preview.hidden = full.checked;
    mode.disabled = steps.disabled = title.disabled = writing || retry;
    for (const box of boxes.values()) box.disabled = selected >= NOTE_TASK_BATCH_LIMIT && !box.checked;
    ui.cancel.disabled = writing;
    confirm.disabled = writing || checklist.checked && (stale || !title.value.trim());
    confirm.textContent = writing ? 'Creating checklist…'
      : retry ? 'Retry save' : checklist.checked ? 'Create checklist' : 'Continue to copy';
  };

  const changed = () => { request = undefined; update(); };
  mode.addEventListener('change', update);
  title.addEventListener('input', changed);
  steps.addEventListener('change', changed);
  confirm.addEventListener('click', async () => {
    if (!ui.alive() || confirm.disabled) return;
    if (full.checked) { ui.close({ kind: 'full' }); return; }
    const input = request ??= {
      note_id: options.note.id,
      note_created_at: options.note.created_at,
      revision: options.revision,
      title: title.value.trim(),
      lines: [...boxes].filter(([, box]) => box.checked).map(([line]) => line),
      request_id: doc.defaultView!.crypto.randomUUID(),
    };
    writing = true;
    error.hidden = true;
    update();
    try {
      const saved = await options.start(input);
      if (!ui.alive()) return;
      if (!saved?.note?.id || saved.note.id === options.note.id || saved.note.source_id !== options.note.source_id
        || saved.task_count !== input.lines.length) {
        retry = true;
        error.textContent = 'The save could not be confirmed. Retry to finish opening the same checklist.';
        error.hidden = false;
        error.focus();
        return;
      }
      ui.close({ kind: 'checklist', saved });
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      retry = failure.kind === 'in_doubt' || failure.kind === 'unresponsive' || retry && failure.kind !== 'error';
      stale = failure.code === 'resource_changed';
      error.textContent = retry ? 'The save could not be confirmed. Retry to finish opening the same checklist.' : failure.copy;
      error.hidden = false;
      error.focus();
    } finally {
      writing = false;
      if (ui.alive()) update();
    }
  });

  ui.body.append(mode, preview, error);
  update();
  ui.show();
  ui.actions.append(confirm);
  return ui.result;
};
