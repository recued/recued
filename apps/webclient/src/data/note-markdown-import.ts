import { NOTE_MARKDOWN_IMPORT_LIMITS as limits, type NoteMarkdownImportApplyRequest, type NoteMarkdownImportComparison,
  type NoteMarkdownImportAttachment, type NoteMarkdownImportItem, type NoteMarkdownImportPreview, type NoteMarkdownImportPreviewRequest,
  type NoteMarkdownImportRelinkRequest, type NoteMarkdownImportRequest, type NoteMarkdownImportResult, type NoteMarkdownImportUpload } from '@recued/contracts';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { e } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

export interface NoteMarkdownImportCallers {
  preview(input: NoteMarkdownImportPreviewRequest): Promise<NoteMarkdownImportPreview>;
  apply(input: NoteMarkdownImportApplyRequest): Promise<NoteMarkdownImportResult>;
  relink(input: NoteMarkdownImportRelinkRequest): Promise<NoteMarkdownImportPreview>;
  upload?(file: File, importFile: NoteMarkdownImportUpload, progress: (sent: number, total: number) => void, signal: AbortSignal): Promise<unknown>;
}

const readMarkdownFolder = async (selection: File[]): Promise<NoteMarkdownImportRequest> => {
  const files = selection.filter(file => /\.md$/iu.test(file.name));
  if (!files.length) throw new Error('Choose a folder with Markdown (.md) files.');
  if (files.length > limits.files) throw new Error(`Choose a folder with up to ${limits.files} Markdown files.`);
  if (files.some(file => file.size > limits.file_bytes) || files.reduce((total, file) => total + file.size, 0) > limits.total_bytes) {
    throw new Error('Choose up to 512 KB of Markdown, with up to 256 KB per file.');
  }
  const folder = files[0]!.webkitRelativePath.split('/')[0]!;
  const prefix = `${folder}/`;
  if (!folder || !files.every(file => file.webkitRelativePath.startsWith(prefix))) throw new Error('Choose one folder.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const values = await Promise.all(files.map(async file => {
    const path = file.webkitRelativePath.slice(prefix.length);
    try { return { path, body: decoder.decode(await file.arrayBuffer()) }; }
    catch { throw new Error(`Could not read ${path} as UTF-8 Markdown.`); }
  }));
  return { folder, files: values };
};

const noteLabel = (count: number): string => `${count} ${count === 1 ? 'note' : 'notes'}`;
const fileLabel = (count: number): string => `${count} linked ${count === 1 ? 'file' : 'files'}`;
const selectedAttachmentPaths = (notes: NoteMarkdownImportItem[], selected: ReadonlyMap<string, string>) =>
  new Set(notes.filter(note => note.state === 'new' || selected.has(note.path)).flatMap(note => note.attachment_paths ?? []));

const folderAttachments = (files: File[], folder: string): Map<string, File | null> => {
  const selected = new Map<string, File | null>();
  const prefix = `${folder}/`;
  for (const file of files) {
    if (!file.webkitRelativePath.startsWith(prefix) || file.size <= 0 || /\.md$/iu.test(file.name)) continue;
    const path = file.webkitRelativePath.slice(prefix.length).normalize('NFC');
    selected.set(path, selected.has(path) ? null : file);
  }
  return selected;
};

const hashFile = async (file: File, signal: AbortSignal): Promise<string> => {
  const digest = sha256.create();
  const chunk = 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunk) {
    signal.throwIfAborted();
    digest.update(new Uint8Array(await file.slice(offset, offset + chunk).arrayBuffer()));
  }
  return bytesToHex(digest.digest());
};

const stateLabel: Record<NoteMarkdownImportItem['state'], string> = {
  new: 'New note', imported: 'Saved note', changed: 'File changed. Existing note kept.',
  unavailable: 'Earlier import unavailable', empty: 'Empty file',
};

const reviewRows = (notes: NoteMarkdownImportItem[], applied: boolean, selected: ReadonlyMap<string, string>): string => notes.map((note, index) => `
  <li><strong>${e(note.title)}</strong>
    <small id="note-markdown-import-path-${index}">${e(note.path)} · ${!applied && note.can_update ? (selected.has(note.path) ? 'Update selected' : 'File changed') : !applied && note.relink ? 'Possible rename' : stateLabel[note.state]}</small>
    ${note.excerpt && !applied ? `<p class="note-markdown-import-excerpt">${e(note.excerpt)}</p>` : ''}
    ${note.linked_count ? `<p>${note.linked_count} ${note.linked_count === 1 ? 'note link' : 'note links'}</p>` : ''}
    ${note.attachment_paths?.length ? `<details><summary>${fileLabel(note.attachment_paths.length)}</summary>
      <ul>${note.attachment_paths.map(path => `<li>${e(path)}</li>`).join('')}</ul></details>` : ''}
    ${note.unresolved_count ? `<details><summary>Unresolved links (${note.unresolved_count})</summary>
      <ul>${note.unresolved_links.map(link => `<li>${e(link)}</li>`).join('')}</ul></details>` : ''}
    ${!applied && note.can_update ? `<button type="button" class="work-entity-dialog-cancel"
      aria-label="Compare ${e(note.title)}" aria-describedby="note-markdown-import-path-${index}" data-import-compare-index="${index}">Compare</button>` : ''}
    ${!applied && note.relink ? `<p id="note-markdown-import-relink-${index}">
      ${e(note.relink.title)} · ${e(note.relink.from_path)} → ${e(note.path)}</p>
      <button type="button" class="work-entity-dialog-cancel" data-import-relink-index="${index}"
        aria-label="Relink to existing note ${e(note.relink.title)}" aria-describedby="note-markdown-import-relink-${index}">Relink to existing note</button>` : ''}
    ${note.note_id ? `<a class="note-markdown-import-open" href="${e(serializeShellRoute('data', 'note', note.note_id))}">Open ${e(note.title)}</a>` : ''}
  </li>`).join('');

export const createNoteMarkdownImport = (doc: Document, callers?: NoteMarkdownImportCallers) => {
  let active: { current(): boolean; close(restoreFocus: boolean): void } | undefined;
  let saving = false;
  return {
    pending: () => saving,
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(current: () => boolean, focusTrigger: () => void, onImported: () => void) {
      if (!callers || active || !current()) return;
      const dialog = doc.createElement('dialog');
      if (typeof dialog.showModal !== 'function') return;
      dialog.className = 'note-markdown-import';
      dialog.setAttribute('aria-labelledby', 'note-markdown-import-title');
      dialog.innerHTML = `
        <h2 id="note-markdown-import-title">Import Markdown folder</h2>
        <div class="note-markdown-import-body">
          <div data-import-folder>
            <label>Markdown folder <input type="file" multiple webkitdirectory></label>
            <p data-import-status role="status" tabindex="-1"></p>
            <ul data-import-notes aria-label="Notes in this folder" hidden></ul>
          </div>
          <section data-import-comparison aria-labelledby="note-markdown-import-compare-title" hidden>
            <h3 id="note-markdown-import-compare-title" tabindex="-1"></h3>
            <div class="note-markdown-import-comparison">
              <section aria-label="Saved note"><h4>Saved note</h4><pre data-saved-markdown></pre></section>
              <section aria-label="Incoming Markdown"><h4>Incoming Markdown</h4><pre data-incoming-markdown></pre></section>
            </div>
          </section>
        </div>
        <footer>
          <p data-import-error role="alert" hidden></p>
          <div class="note-markdown-import-actions" data-import-folder-actions>
            <button type="button" class="work-entity-dialog-cancel" data-import-close>Cancel</button>
            <button type="button" class="work-entity-dialog-cancel" data-import-retry hidden>Review again</button>
            <button type="button" class="work-entity-dialog-submit" data-import-save hidden>Import notes</button>
          </div>
          <div class="note-markdown-import-actions" data-import-comparison-actions hidden>
            <button type="button" class="work-entity-dialog-cancel" data-import-back>Back to folder</button>
            <button type="button" class="work-entity-dialog-submit" data-import-select>Select update</button>
          </div>
        </footer>`;
      const lookup = <T extends HTMLElement = HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
      const picker = lookup<HTMLInputElement>('input');
      const folder = lookup('[data-import-folder]');
      const folderActions = lookup('[data-import-folder-actions]');
      const comparisonPanel = lookup('[data-import-comparison]');
      const comparisonActions = lookup('[data-import-comparison-actions]');
      const comparisonTitle = lookup('#note-markdown-import-compare-title');
      const select = lookup<HTMLButtonElement>('[data-import-select]');
      const status = lookup('[data-import-status]');
      const error = lookup('[data-import-error]');
      const list = lookup('[data-import-notes]');
      const close = lookup<HTMLButtonElement>('[data-import-close]');
      const retry = lookup<HTMLButtonElement>('[data-import-retry]');
      const save = lookup<HTMLButtonElement>('[data-import-save]');
      let input: NoteMarkdownImportRequest | undefined;
      let localFiles = new Map<string, File | null>();
      let preview: NoteMarkdownImportPreview | undefined;
      let comparison: NoteMarkdownImportComparison | undefined;
      const selected = new Map<string, string>();
      const abort = new AbortController();
      const owner = {
        current,
        close(restoreFocus: boolean) {
          if (active !== owner) return;
          active = undefined; saving = false;
          abort.abort();
          dialog.close(); dialog.remove();
          if (restoreFocus && current()) focusTrigger();
        },
      };
      const stillOpen = () => active === owner && current();
      const report = (message: string) => {
        status.textContent = '';
        error.hidden = false; error.textContent = message;
        retry.hidden = !input;
        save.hidden = list.hidden = true;
        (input ? retry : picker).focus({ preventScroll: true });
      };
      const renderReview = (review: NoteMarkdownImportPreview) => {
        const ready = review.notes.filter(note => note.state === 'new').length;
        const updates = selected.size;
        const importAction = ready ? `Import ${noteLabel(ready)}` : '';
        const updateAction = updates ? `Update ${noteLabel(updates)}` : '';
        status.textContent = ready ? `${noteLabel(ready)} ready to import from ${review.folder}.` : `No new notes to import from ${review.folder}.`;
        if (updates) status.textContent += ` ${noteLabel(updates)} selected to update.`;
        const files = selectedAttachmentPaths(review.notes, selected).size;
        if (files) status.textContent += ` ${fileLabel(files)} to attach.`;
        list.innerHTML = reviewRows(review.notes, false, selected);
        list.hidden = false;
        save.textContent = ready && updates ? `${importAction} and update ${noteLabel(updates)}` : importAction || updateAction;
        save.hidden = !ready && !updates;
      };
      const finishComparison = (toggleSelection: boolean) => {
        if (!preview || !comparison) return;
        const { path, review_token } = comparison;
        if (toggleSelection) {
          if (selected.has(path)) selected.delete(path);
          else selected.set(path, review_token);
          renderReview(preview);
        }
        comparison = undefined;
        comparisonPanel.hidden = comparisonActions.hidden = true;
        lookup('[data-saved-markdown]').textContent = '';
        lookup('[data-incoming-markdown]').textContent = '';
        folder.hidden = folderActions.hidden = false;
        const index = preview.notes.findIndex(note => note.path === path);
        list.querySelector<HTMLButtonElement>(`[data-import-compare-index="${index}"]`)?.focus();
      };
      const compareNote = async (index: number) => {
        const note = preview?.notes[index];
        if (!input || !preview || !note?.can_update || picker.disabled || !stillOpen()) return;
        picker.disabled = save.disabled = true;
        error.hidden = true;
        try {
          const result = await callers.preview({ ...input, compare_path: note.path });
          if (!stillOpen()) return;
          if (result.revision !== preview.revision || result.comparison?.path !== note.path) {
            preview = undefined;
            selected.clear();
            report('The notes changed. Review the folder again before saving.');
            return;
          }
          comparison = result.comparison;
          comparisonTitle.textContent = note.path;
          lookup('[data-saved-markdown]').textContent = comparison.saved_markdown;
          lookup('[data-incoming-markdown]').textContent = comparison.incoming_markdown;
          select.textContent = selected.has(note.path) ? 'Remove update' : 'Select update';
          folder.hidden = folderActions.hidden = true;
          comparisonPanel.hidden = comparisonActions.hidden = false;
          lookup('.note-markdown-import-body').scrollTop = 0;
          comparisonTitle.focus();
        } catch (cause) {
          if (!stillOpen()) return;
          error.textContent = classifyRpcError(cause).copy;
          error.hidden = false;
        } finally {
          if (stillOpen()) picker.disabled = save.disabled = false;
        }
      };
      const showReview = async (selection?: File[]) => {
        if (picker.disabled || !stillOpen()) return;
        if (selection) { input = undefined; localFiles.clear(); }
        selected.clear();
        preview = undefined; picker.disabled = true;
        close.textContent = 'Cancel'; error.hidden = retry.hidden = save.hidden = list.hidden = true;
        status.textContent = 'Checking this folder…';
        try {
          if (selection) {
            input = await readMarkdownFolder(selection);
            localFiles = folderAttachments(selection, input.folder);
          }
          if (!input || !stillOpen()) return;
          let result = await callers.preview(input);
          if (!stillOpen()) return;
          if (callers.upload && localFiles.size && result.attachment_paths?.length && input.attachments === undefined) {
            const attachments: NoteMarkdownImportAttachment[] = [];
            for (const path of result.attachment_paths) {
              const file = localFiles.get(path);
              if (!file) continue;
              status.textContent = `Checking linked file ${path}…`;
              attachments.push({ path, size: file.size, content_hash: await hashFile(file, abort.signal) });
              if (!stillOpen()) return;
            }
            if (attachments.length) {
              input = { ...input, attachments };
              result = await callers.preview(input);
              if (!stillOpen()) return;
            }
          }
          preview = result;
          renderReview(result);
          status.focus({ preventScroll: true });
        } catch (cause) {
          if (stillOpen()) {
            picker.disabled = false;
            report(selection && !input && cause instanceof Error ? cause.message : classifyRpcError(cause).copy);
          }
        } finally {
          if (stillOpen()) picker.disabled = false;
        }
      };
      const relinkNote = async (index: number, button: HTMLButtonElement) => {
        const note = preview?.notes[index];
        if (!input || !preview || !note?.relink || picker.disabled || !stillOpen()) return;
        const { note_id, title } = note.relink;
        const request = { ...input, path: note.path, note_id, revision: preview.revision };
        saving = true; close.disabled = picker.disabled = save.disabled = button.disabled = true;
        error.hidden = true;
        status.textContent = 'Relinking note…';
        try {
          const result = await callers.relink(request);
          if (!stillOpen()) return;
          if (!result.notes.some(item => item.path === note.path && item.note_id === note_id
            && (item.state === 'imported' || item.state === 'changed'))) {
            preview = undefined;
            report('Could not confirm the new note path. Review the folder to check the linked note.');
            return;
          }
          selected.clear();
          preview = result;
          renderReview(result);
          status.textContent = `Relinked ${title} to ${note.path}. ${status.textContent}`;
          status.focus({ preventScroll: true });
          onImported();
        } catch (cause) {
          if (!stillOpen()) return;
          preview = undefined;
          const failure = classifyRpcError(cause);
          report(failure.code === 'resource_changed' ? 'The notes changed. Review the folder again before linking.'
            : 'Could not confirm the relink. Review the folder to check the linked note.');
        } finally {
          if (active === owner) {
            saving = false;
            close.disabled = picker.disabled = save.disabled = button.disabled = false;
          }
        }
      };
      const importFolder = async () => {
        if (!input || !preview || save.hidden || picker.disabled || !stillOpen()) return;
        const updates = [...selected].map(([path, review_token]) => ({ path, review_token }));
        const request = { ...input, revision: preview.revision, ...(updates.length ? { updates } : {}) };
        const paths = selectedAttachmentPaths(preview.notes, selected);
        const pending = preview.attachments?.filter(file => paths.has(file.path) && !file.saved) ?? [];
        saving = true; close.disabled = picker.disabled = save.disabled = true;
        error.hidden = true;
        status.textContent = 'Saving notes…';
        try {
          for (const planned of pending) {
            const file = localFiles.get(planned.path);
            if (!callers.upload || !file) throw new Error('Choose the Markdown folder again to save its linked files.');
            status.textContent = `Saving linked file ${planned.path}…`;
            await callers.upload(file, planned.upload, (sent, total) => {
              if (stillOpen() && sent > 0 && total > 0) status.textContent = `Saving linked file ${planned.path} (${Math.floor(sent / total * 100)}%)…`;
            }, abort.signal);
            if (!stillOpen()) return;
          }
          status.textContent = 'Saving notes…';
          const result = await callers.apply(request);
          if (!stillOpen()) return;
          const counts = [];
          if (result.created_count) counts.push(`Imported ${noteLabel(result.created_count)}.`);
          if (result.updated_count) counts.push(`Updated ${noteLabel(result.updated_count)}.`);
          if (result.attached_file_count) counts.push(`Attached ${fileLabel(result.attached_file_count)}.`);
          status.textContent = counts.join(' ') || 'Folder checked.';
          selected.clear();
          list.innerHTML = reviewRows(result.notes, true, selected);
          close.textContent = 'Done'; save.hidden = true;
          preview = undefined;
          status.focus({ preventScroll: true });
          onImported();
        } catch (cause) {
          if (!stillOpen()) return;
          preview = undefined;
          const failure = classifyRpcError(cause);
          report(failure.code === 'resource_changed' ? 'The notes changed. Review the folder again before saving.'
            : pending.length ? 'Could not confirm the import. Review the folder to check its saved notes and files.'
              : 'Could not confirm the import. Review the folder to check which notes are saved.');
        } finally {
          if (active === owner) {
            saving = false;
            close.disabled = picker.disabled = save.disabled = false;
          }
        }
      };
      picker.addEventListener('change', () => {
        const files = [...picker.files ?? []]; picker.value = '';
        if (files.length) void showReview(files);
      });
      retry.addEventListener('click', () => { void showReview(); });
      save.addEventListener('click', () => { void importFolder(); });
      close.addEventListener('click', () => { if (!saving) owner.close(true); });
      lookup('[data-import-back]').addEventListener('click', () => finishComparison(false));
      select.addEventListener('click', () => finishComparison(true));
      list.addEventListener('click', event => {
        const target = event.target as HTMLElement | null;
        const compare = target?.closest<HTMLButtonElement>('[data-import-compare-index]');
        if (compare) void compareNote(Number(compare.dataset.importCompareIndex));
        const relink = target?.closest<HTMLButtonElement>('[data-import-relink-index]');
        if (relink) void relinkNote(Number(relink.dataset.importRelinkIndex), relink);
        const link = target?.closest<HTMLAnchorElement>('.note-markdown-import-open');
        if (link && saving) { event.preventDefault(); return; }
        if (link && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
          event.preventDefault();
          owner.close(false);
          if (doc.defaultView) doc.defaultView.location.hash = link.hash;
        }
      });
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (comparison) finishComparison(false);
        else if (!saving) owner.close(true);
      });
      dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
      active = owner;
      doc.body.append(dialog); dialog.showModal(); picker.focus();
    },
  };
};

export const NOTE_MARKDOWN_IMPORT_STYLES = `
.work-entity-header-actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; }
.note-markdown-import { width:min(40rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px); box-sizing:border-box;
  border:1px solid var(--border); border-radius:12px; background:var(--surface); color:var(--fg); padding:0; overflow:hidden; }
.note-markdown-import[open] { display:flex; flex-direction:column; }
.note-markdown-import::backdrop { background:#0006; }
.note-markdown-import h2,.note-markdown-import footer { flex:none; margin:0; padding:12px 16px; }
.note-markdown-import h2 { border-bottom:1px solid var(--border); font-size:1.2rem; }
.note-markdown-import footer { border-top:1px solid var(--border); }
.note-markdown-import [hidden] { display:none; }
.note-markdown-import-body { min-height:0; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; padding:12px 16px; }
.note-markdown-import label { display:grid; gap:6px; }
.note-markdown-import input { max-width:100%; }
.note-markdown-import [data-import-status]:empty { display:none; }
.note-markdown-import [data-import-notes] { list-style:none; padding:0; margin:0; }
.note-markdown-import [data-import-notes] > li { display:grid; gap:4px; border-top:1px solid var(--border); padding:10px 0; }
.note-markdown-import [data-import-notes] p { margin:0; }
.note-markdown-import-excerpt { white-space:pre-line; }
.note-markdown-import [data-import-compare-index],.note-markdown-import [data-import-relink-index] { justify-self:start; }
.note-markdown-import [data-import-comparison] h3 { margin:0 0 12px; }
.note-markdown-import-comparison { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr)); gap:12px; }
.note-markdown-import-comparison section { min-width:0; padding:10px; border:1px solid var(--border); border-radius:8px; }
.note-markdown-import-comparison h4 { margin:0 0 8px; }
.note-markdown-import-comparison pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; }
.note-markdown-import-actions { display:flex; flex-wrap:wrap; gap:8px; justify-content:flex-end; }
.note-markdown-import [data-import-error] { margin:0 0 8px; color:var(--danger,var(--fg)); overflow-wrap:anywhere; }
`;
