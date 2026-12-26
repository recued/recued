import { formatClientDateTime, formatClientDateTimes } from '@recued/ui-shared';
import type {
  NoteVersionList, NoteVersionListRequest, NoteVersionPreview, NoteVersionRequest,
  NoteVersionRestoreRequest, NoteVersionRestoreResult,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface NoteVersionCallers {
  list(input: NoteVersionListRequest): Promise<NoteVersionList>;
  preview(input: NoteVersionRequest): Promise<NoteVersionPreview>;
  restore(input: NoteVersionRestoreRequest): Promise<NoteVersionRestoreResult>;
}

export function createNoteVersionsDialog(doc: Document, callers?: NoteVersionCallers) {
  let active: { current(): boolean; close(restoreFocus: boolean): void } | undefined;
  let restoring = false;

  return {
    pending: () => restoring,
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(id: string, current: () => boolean, onRestored: (result: NoteVersionRestoreResult) => void, focusTrigger: () => void) {
      if (!callers || active || !current()) return;
      const dialog = doc.createElement('dialog');
      if (typeof dialog.showModal !== 'function') return;
      dialog.className = 'note-versions-dialog';
      dialog.setAttribute('aria-labelledby', 'note-versions-title');
      dialog.innerHTML = `
        <h2 id="note-versions-title">Version history</h2>
        <div class="note-versions-body" tabindex="0" role="region" aria-label="Note version comparison">
          <label data-version-picker hidden>Saved version <select></select></label>
          <p data-history-status role="status"></p>
          <section data-version-attachments aria-labelledby="note-version-attachments-title" hidden>
            <h3 id="note-version-attachments-title">Attachment changes</h3>
            <ul data-attachment-changes></ul>
            <p data-attachments-unavailable hidden>You can still restore the title and text.</p>
            <label data-attachments-option hidden><input type="checkbox" data-include-attachments> Include attachment changes</label>
          </section>
          <div data-version-comparison hidden>
            <section aria-label="Current note">
              <h3>Current note</h3>
              <p data-current-title></p>
              <pre data-current-body></pre>
            </section>
            <section aria-label="Selected version">
              <h3>Selected version</h3>
              <p data-saved-title></p>
              <pre data-saved-body></pre>
            </section>
          </div>
        </div>
        <footer>
          <p data-history-error role="alert" hidden></p>
          <div class="note-versions-actions">
            <button type="button" class="work-entity-dialog-cancel" data-reload hidden>Refresh versions</button>
            <button type="button" class="work-entity-dialog-cancel" data-close>Close</button>
            <button type="button" class="work-entity-dialog-submit" data-restore disabled>Restore this version</button>
          </div>
        </footer>`;
      const lookup = <T extends HTMLElement = HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
      const picker = lookup<HTMLLabelElement>('[data-version-picker]');
      const versions = lookup<HTMLSelectElement>('select');
      const status = lookup('[data-history-status]');
      const error = lookup('[data-history-error]');
      const comparison = lookup('[data-version-comparison]');
      const attachments = lookup('[data-version-attachments]');
      const includeAttachments = lookup<HTMLInputElement>('[data-include-attachments]');
      const close = lookup<HTMLButtonElement>('[data-close]');
      const reload = lookup<HTMLButtonElement>('[data-reload]');
      const restore = lookup<HTMLButtonElement>('[data-restore]');
      let request = 0;
      let preview: NoteVersionPreview | undefined;
      const owner = {
        current,
        close(restoreFocus: boolean) {
          if (active !== owner) return;
          active = undefined;
          restoring = false;
          dialog.close();
          dialog.remove();
          if (restoreFocus && current()) focusTrigger();
        },
      };
      const stillOpen = () => active === owner && current();
      const textDiffers = (version: NoteVersionPreview) =>
        version.current.title !== version.saved.title || version.current.body !== version.saved.body;
      const syncRestore = () => {
        restore.disabled = !preview || restoring || (!textDiffers(preview) && !includeAttachments.checked);
      };
      const report = (message: string) => {
        status.textContent = '';
        error.textContent = message;
        error.hidden = false;
        reload.hidden = false;
      };
      const beginLoad = (message: string) => {
        preview = undefined;
        includeAttachments.checked = false;
        includeAttachments.disabled = true;
        syncRestore();
        comparison.hidden = attachments.hidden = true;
        error.hidden = reload.hidden = true;
        status.textContent = message;
        return ++request;
      };
      const showVersion = async (version: number) => {
        const generation = beginLoad('Loading comparison…');
        try {
          const result = await callers.preview({ id, version });
          if (!stillOpen() || generation !== request) return;
          preview = result;
          lookup('[data-current-title]').textContent = result.current.title || 'Untitled note';
          lookup('[data-current-body]').textContent = result.current.body;
          lookup('[data-saved-title]').textContent = result.saved.title || 'Untitled note';
          lookup('[data-saved-body]').textContent = result.saved.body;
          const changes = result.attachment_changes ?? [];
          const labels = { add: 'Add', remove: 'Remove', unavailable: 'Unavailable' };
          lookup('[data-attachment-changes]').replaceChildren(...changes.map(change => {
            const row = doc.createElement('li');
            const action = doc.createElement('strong');
            action.textContent = labels[change.state];
            const date = change.version_saved_at;
            row.append(action, ` ${change.filename}${date !== undefined && Number.isFinite(date) ? ` · ${formatClientDateTime(date)}` : ''}`);
            return row;
          }));
          const unavailable = changes.some(change => change.state === 'unavailable');
          lookup('[data-attachments-unavailable]').hidden = !unavailable;
          lookup('[data-attachments-option]').hidden = includeAttachments.disabled = unavailable || !changes.length;
          attachments.hidden = changes.length === 0;
          comparison.hidden = false;
          status.textContent = !textDiffers(result) && !changes.length ? 'This version matches the current note.' : '';
          syncRestore();
        } catch (cause) {
          if (stillOpen() && generation === request) report(classifyRpcError(cause).copy);
        }
      };
      const load = async () => {
        const selected = versions.value;
        const generation = beginLoad('Loading saved versions…');
        versions.disabled = true;
        try {
          const result = await callers.list({ id });
          if (!stillOpen() || generation !== request) return;
          // Two versions saved within the same minute show the second.
          const saved = formatClientDateTimes(result.versions.map(version => version.saved_at));
          const choices = result.versions.map((version, at) => {
            const option = doc.createElement('option');
            option.value = String(version.version);
            option.textContent = `${saved[at]} · ${version.title || 'Untitled note'}`;
            return option;
          });
          versions.replaceChildren(...choices);
          if (choices.some(option => option.value === selected)) versions.value = selected;
          picker.hidden = choices.length === 0;
          versions.disabled = false;
          if (choices.length) await showVersion(Number(versions.value));
          else status.textContent = 'Earlier versions will appear here after you save a change to the title or text.';
        } catch (cause) {
          if (stillOpen() && generation === request) report(classifyRpcError(cause).copy);
        }
      };
      const save = async () => {
        if (!preview || restore.disabled || restoring || !stillOpen()) return;
        const reviewed = preview;
        const restoreAttachments = includeAttachments.checked;
        restoring = true;
        versions.disabled = close.disabled = restore.disabled = includeAttachments.disabled = true;
        status.textContent = 'Restoring this version…';
        try {
          const result = await callers.restore({
            id, version: reviewed.saved.version, expected_revision: reviewed.expected_revision,
            ...(restoreAttachments ? { restore_attachments: true } : {}),
          });
          if (!stillOpen()) return;
          owner.close(false);
          onRestored(result);
        } catch (cause) {
          if (!stillOpen()) return;
          preview = undefined;
          const failure = classifyRpcError(cause);
          report(failure.code === 'resource_changed' || failure.code === 'not_found'
            ? 'The note or saved version changed. Refresh versions and review the comparison again.'
            : `${failure.copy} Refresh versions to check the current note.`);
          reload.focus();
        } finally {
          if (active === owner) {
            restoring = false;
            close.disabled = false;
          }
        }
      };
      versions.addEventListener('change', () => { if (!restoring && versions.value) void showVersion(Number(versions.value)); });
      includeAttachments.addEventListener('change', syncRestore);
      reload.addEventListener('click', () => { close.focus(); void load(); });
      restore.addEventListener('click', () => { void save(); });
      close.addEventListener('click', () => { if (!restoring) owner.close(true); });
      dialog.addEventListener('cancel', event => { event.preventDefault(); if (!restoring) owner.close(true); });
      dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') event.stopPropagation();
      });
      active = owner;
      doc.body.append(dialog);
      dialog.showModal();
      close.focus();
      void load();
    },
  };
}

export const NOTE_VERSIONS_STYLES = `
.note-versions-dialog { width:min(50rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px); box-sizing:border-box;
  border:1px solid var(--border); border-radius:12px; background:var(--surface); color:var(--fg); padding:0; overflow:hidden; }
.note-versions-dialog[open] { display:flex; flex-direction:column; }
.note-versions-dialog::backdrop { background:#0006; }
.note-versions-dialog h2,.note-versions-dialog footer { flex:none; margin:0; padding:12px 16px; }
.note-versions-dialog h2 { border-bottom:1px solid var(--border); font-size:1.2rem; }
.note-versions-dialog footer { border-top:1px solid var(--border); }
.note-versions-body { min-height:0; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; padding:12px 16px; }
.note-versions-body label { display:block; }
.note-versions-body select { max-width:100%; }
.note-versions-dialog [hidden] { display:none; }
.note-versions-body [data-history-status]:empty { display:none; }
.note-versions-body [data-version-comparison]:not([hidden]) { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr)); gap:12px; }
.note-versions-body section { min-width:0; }
.note-versions-body h3 { margin:12px 0 4px; font-size:1rem; }
.note-versions-body [data-version-attachments] { margin-block-end:12px; }
.note-versions-body [data-attachment-changes] { margin:4px 0 8px; padding-inline-start:20px; }
.note-versions-body pre { white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; margin:4px 0; }
.note-versions-actions { display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap; }
.note-versions-dialog [data-history-error] { margin:0 0 8px; color:var(--danger,var(--fg)); overflow-wrap:anywhere; }
`;
