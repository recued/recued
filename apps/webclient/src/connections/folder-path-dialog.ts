import type {
  FileFolderPathApplyRequest,
  FileFolderPathPreview,
  FileFolderPathRequest,
  FileFolderPathResult,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface FolderPathCallers {
  preview(input: FileFolderPathRequest): Promise<FileFolderPathPreview>;
  apply(input: FileFolderPathApplyRequest): Promise<FileFolderPathResult>;
}

export const openFolderPathDialog = (
  doc: Document, slug: string, callers: FolderPathCallers, signal: AbortSignal,
): Promise<FileFolderPathResult | null> => {
  const ui = createFilePickerDialog<never>(doc, 'Change folder path', signal);
  const description = doc.createElement('p');
  description.textContent = 'Enter the new path for ' + slug + ' on the server. Existing links and recipes will use the new folder.';
  const label = doc.createElement('label');
  const input = doc.createElement('input');
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  label.textContent = 'New folder path';
  label.style.display = 'block';
  label.append(input);
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const details = doc.createElement('div');
  const submit = doc.createElement('button');
  submit.type = 'button';
  ui.body.append(description, label, status, details);
  ui.actions.append(submit);

  let busy = false;
  let preview: FileFolderPathPreview | undefined;
  let changed: FileFolderPathResult | null = null;
  const message = (copy: string) => {
    status.textContent = copy;
    status.hidden = !copy;
  };
  const renderControls = () => {
    input.disabled = busy;
    submit.disabled = busy || input.value.length === 0;
    submit.hidden = changed !== null;
    ui.cancel.disabled = busy && preview !== undefined;
    ui.cancel.textContent = changed ? 'Close' : 'Cancel';
    submit.textContent = busy ? (preview ? 'Changing path…' : 'Checking folder…')
      : preview ? 'Change folder path' : 'Preview folder';
  };
  const showPreview = (review: FileFolderPathPreview) => {
    const locations = doc.createElement('p');
    locations.textContent = 'From ' + review.current_path + ' to ' + review.path;
    const counts = doc.createElement('p');
    counts.textContent = [
      review.present + ' with the same size and modified time', review.changed + ' changed',
      review.missing + ' missing', review.added + ' new',
    ].join(' · ');
    details.append(locations, counts);
    if (review.missing) {
      const warning = doc.createElement('p');
      warning.textContent = 'Existing links to missing files will stop opening.';
      details.append(warning);
    }
    const labels = { changed: 'Changed files', missing: 'Missing files', added: 'New files' };
    for (const change of ['missing', 'changed', 'added'] as const) {
      const examples = review.examples.filter(file => file.change === change);
      if (!examples.length) continue;
      const heading = doc.createElement('h3');
      heading.textContent = labels[change] + (examples.length < review[change] ? ' (first ' + examples.length + ')' : '');
      const files = doc.createElement('ul');
      for (const file of examples) {
        const item = doc.createElement('li');
        item.textContent = file.path;
        files.append(item);
      }
      details.append(heading, files);
    }
  };
  const run = async () => {
    if (busy || changed || !input.value) return;
    busy = true;
    const reviewed = preview;
    renderControls();
    message(reviewed ? 'Switching the watched folder…' : 'Comparing the destination with indexed files…');
    try {
      if (reviewed) {
        const result = await callers.apply({ slug, path: reviewed.path, revision: reviewed.revision });
        if (!ui.alive()) return;
        changed = result;
        message('Folder path changed to ' + changed.path + '.');
        details.replaceChildren();
        description.hidden = label.hidden = true;
      } else {
        const result = await callers.preview({ slug, path: input.value });
        if (!ui.alive()) return;
        preview = result;
        message('Folder preview ready.');
        showPreview(preview);
      }
    } catch (error) {
      if (!ui.alive()) return;
      preview = undefined;
      details.replaceChildren();
      message(classifyRpcError(error).code === 'unknown_method'
        ? 'Update this server to change a watched folder path.' : humanizeRpcError(error));
    } finally {
      if (ui.alive()) {
        busy = false;
        renderControls();
        if (changed) ui.cancel.focus();
        else if (preview) submit.focus();
        else input.focus();
      }
    }
  };
  input.addEventListener('input', () => {
    preview = undefined;
    details.replaceChildren();
    message('');
    renderControls();
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || preview) return;
    event.preventDefault();
    void run();
  });
  submit.addEventListener('click', () => { void run(); });
  renderControls();
  ui.show();
  if (ui.alive()) input.focus();
  return ui.result.then(() => changed);
};
