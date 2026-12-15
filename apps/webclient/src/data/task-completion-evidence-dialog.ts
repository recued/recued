import {
  TASK_COMPLETION_NOTE_MAX, type FileAttachmentSelection, type TaskCompletionEvidenceInput,
} from '@recued/contracts';
import { createFilePickerDialog, openExistingFilePicker, type ChatFileListCaller } from '../chat/existing-file-picker.js';
import type { FilePreviewCallers } from '../files/file-preview.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

type EvidenceDraft = Pick<TaskCompletionEvidenceInput, 'request_id' | 'note' | 'file'>;

export const openTaskCompletionEvidenceDialog = (
  doc: Document,
  options: {
    title: string;
    initialNote?: string;
    save: (draft: EvidenceDraft) => Promise<void>;
    listFiles?: ChatFileListCaller;
    previewFiles?: FilePreviewCallers;
  },
  signal: AbortSignal,
): Promise<boolean> => {
  const ui = createFilePickerDialog<boolean>(doc, 'Complete with evidence', signal);
  const title = doc.createElement('p'); title.textContent = options.title;
  const label = doc.createElement('label'); label.textContent = 'Completion note';
  label.htmlFor = 'task-completion-evidence-note';
  const note = doc.createElement('textarea');
  note.id = label.htmlFor; note.rows = 4; note.maxLength = TASK_COMPLETION_NOTE_MAX;
  note.value = options.initialNote ?? '';
  note.autofocus = true;
  note.style.cssText = 'box-sizing:border-box;width:100%;padding:8px;font:inherit;color:inherit;background:var(--surface,#fff);resize:vertical';
  const filename = doc.createElement('p'); filename.setAttribute('role', 'status');
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;

  const button = (text: string, click: () => void): HTMLButtonElement => {
    const control = doc.createElement('button');
    control.type = 'button'; control.textContent = text;
    control.addEventListener('click', click);
    return control;
  };
  const choose = button('Choose a saved file', () => { void pickFile(); });
  const remove = button('Remove file', () => {
    file = undefined; draft = undefined; clearError(); paint(); choose.focus();
  });
  const save = button('Complete task', () => { void submit(); });
  let file: FileAttachmentSelection | undefined;
  let draft: EvidenceDraft | undefined;
  let saving = false;
  let picking = false;

  const clearError = (): void => { error.textContent = ''; error.hidden = true; };
  const paint = (): void => {
    note.disabled = saving;
    ui.cancel.disabled = saving;
    choose.disabled = saving || picking;
    remove.disabled = saving || picking;
    remove.hidden = !file;
    filename.textContent = file?.filename ?? '';
    filename.hidden = !file;
    status.textContent = saving ? 'Saving completion…' : '';
    status.hidden = !saving;
    save.disabled = saving || picking || (!note.value.trim() && !file);
  };

  async function pickFile(): Promise<void> {
    if (!options.listFiles || saving || picking) return;
    clearError();
    choose.focus({ preventScroll: true });
    const picker = openExistingFilePicker(doc, options.listFiles, [], ui.signal, undefined, options.previewFiles,
      { single: true, activeOnly: true, title: 'Choose completion file' });
    picking = true; paint();
    const selected = (await picker)?.[0];
    if (!ui.alive()) return;
    picking = false;
    if (selected) { file = selected; draft = undefined; }
    paint(); choose.focus({ preventScroll: true });
  }

  async function submit(): Promise<void> {
    if (save.disabled) return;
    const text = note.value.trim();
    saving = true; clearError(); paint();
    try {
      draft ??= { request_id: crypto.randomUUID(), ...(text ? { note: text } : {}),
        ...(file ? { file: { file_id: file.file_id, selection_revision: file.selection_revision } } : {}) };
      await options.save(draft);
      ui.close(true);
    } catch (cause) {
      if (!ui.alive()) return;
      saving = false; paint();
      error.textContent = humanizeRpcError(cause); error.hidden = false; error.focus();
    }
  }

  note.addEventListener('input', () => { draft = undefined; clearError(); paint(); });
  ui.body.append(title, label, note);
  if (options.listFiles) ui.body.append(filename, choose, remove);
  ui.body.append(error, status); ui.actions.append(save);
  paint(); ui.show();
  return ui.result.then(saved => saved === true);
};
