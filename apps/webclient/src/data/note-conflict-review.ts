import {
  NOTE_TITLE_MAX, RECUED_BUILTIN_SOURCE_ID, workEntityIdFromIdempotencyKey,
  type Note, type WorkEntityGetRpcRequest, type WorkEntityGetRpcResponse,
  type WorkEntityUpsertRpcRequest, type WorkEntityUpsertRpcResponse,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import {
  NOTE_DRAFT_RELATIONS, noteDraftOriginal, noteDraftSameIdentity, sameNoteDraftValues,
  type NoteDraftOriginal, type NoteDraftValues, type NoteRecoveryEntry, type NoteRecoveryStore,
} from './note-draft-recovery.js';

type SavedNote = Extract<WorkEntityGetRpcResponse['entity'], { _kind: 'note' }>;
type NoteSnapshot = { note: SavedNote; revision: string };
const noteSource = RECUED_BUILTIN_SOURCE_ID('note');
const inputTitle = (value: string) => value.replace(/[\r\n]/gu, '');
const inputBody = (value: string) => value.replace(/\r\n?/gu, '\n');

export const localNoteRevision = (note: Note, revision?: string): string | undefined =>
  note.source_id === noteSource && note.connection_id === undefined && revision && /^[a-f0-9]{64}$/u.test(revision)
    ? revision : undefined;

function resolvedLinks(base: NoteDraftValues, draft: NoteDraftValues, saved: NoteDraftValues) {
  return Object.fromEntries(NOTE_DRAFT_RELATIONS.map(key => {
    const removed = new Set(base[key].filter(id => !draft[key].includes(id)));
    const added = draft[key].filter(id => !base[key].includes(id));
    return [key, [...new Set([...saved[key].filter(id => !removed.has(id)), ...added])]];
  })) as Pick<NoteDraftValues, typeof NOTE_DRAFT_RELATIONS[number]>;
}

export function createNoteConflictReview(doc: Document, opts: {
  store?: NoteRecoveryStore;
  get?: (request: WorkEntityGetRpcRequest) => Promise<WorkEntityGetRpcResponse>;
  write?: (request: WorkEntityUpsertRpcRequest) => Promise<WorkEntityUpsertRpcResponse>;
}) {
  let active: { current(): boolean; close(): void } | undefined;
  let saving = false;
  return {
    pending: () => saving,
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    open(spec: {
      draft: NoteRecoveryEntry; original: NoteDraftOriginal; saved: NoteSnapshot;
      current(): boolean; editable(note: SavedNote): boolean;
      onSaved(saved: SavedNote, copy: boolean, cleared: boolean): void; focus(): void;
    }) {
      const { get, write, store } = opts;
      if (active || saving || !get || !write || !store || !spec.current()) return;
      const { draft, original, saved } = spec;
      const savedValues = noteDraftOriginal(saved.note).values;
      let latest: NoteSnapshot | undefined = saved;
      let loading = false;
      const copyKey = `note-draft-copy:${draft.id}`;
      const copyId = workEntityIdFromIdempotencyKey('note', copyKey);
      const ui = createFilePickerDialog<SavedNote>(doc, 'Resolve note draft');
      const dialog = ui.body.closest('dialog')!;
      dialog.classList.add('note-conflict-dialog');
      const style = doc.createElement('style');
      style.textContent = `
        dialog[data-chat-file-picker].note-conflict-dialog { width:min(52rem,calc(100vw - 24px)); }
        .note-conflict-dialog label { margin:.65rem 0 .25rem; font-weight:600; }
        .note-conflict-dialog input,.note-conflict-dialog textarea { box-sizing:border-box; width:100%; padding:.45rem;
          font:inherit; color:inherit; background:var(--surface,#fff); border:1px solid var(--border,#888); border-radius:6px; }
        .note-conflict-dialog textarea { resize:vertical; }
        .note-conflict-comparison { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(15rem,100%),1fr)); gap:.65rem; margin-top:1rem; }
        .note-conflict-comparison details { min-width:0; padding:.65rem; border:1px solid var(--border); border-radius:6px; }
        .note-conflict-comparison summary { cursor:pointer; font-weight:600; }
        .note-conflict-comparison p,.note-conflict-comparison pre { margin:.5rem 0 0; }
        .note-conflict-comparison pre { white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; }
        .note-conflict-dialog [data-note-conflict-status] { flex:none; margin:.35rem 0 0; overflow-wrap:anywhere; }
        .note-conflict-dialog button.note-conflict-save { color:var(--on-accent,#fff); background:var(--accent,#3656bf); border-color:transparent; }
      `;
      dialog.append(style);
      ui.body.innerHTML = `
        <p>The saved note changed while this draft was open. Compare the two versions and edit the text you want to save.</p>
        <label for="note-conflict-title">Resolved title</label>
        <input id="note-conflict-title" type="text" maxlength="${NOTE_TITLE_MAX}">
        <label for="note-conflict-text">Resolved text</label>
        <textarea id="note-conflict-text" rows="5" required></textarea>
        <div class="note-conflict-comparison" aria-label="Note comparison">
          <details open><summary>Saved note</summary><p data-saved-title></p><pre data-saved-text></pre></details>
          <details open><summary>Your draft</summary><p data-draft-title></p><pre data-draft-text></pre></details>
        </div>`;
      const title = ui.body.querySelector<HTMLInputElement>('input')!;
      const body = ui.body.querySelector<HTMLTextAreaElement>('textarea')!;
      const savedLabel = ui.body.querySelector('summary')!;
      // HTML controls normalize line endings. Keep the stored text when the
      // corresponding control still shows the seeded value.
      const initialTitle = inputTitle(draft.values.title) === inputTitle(original.values.title) ? savedValues.title : draft.values.title;
      const initialBody = inputBody(draft.values.body) === inputBody(original.values.body) ? savedValues.body : draft.values.body;
      title.value = initialTitle;
      body.value = initialBody;
      const shownTitle = title.value, shownBody = body.value;
      const showSaved = (note: SavedNote) => {
        savedLabel.textContent = 'Saved note';
        ui.body.querySelector('[data-saved-title]')!.textContent = note.title || 'Untitled note';
        ui.body.querySelector('[data-saved-text]')!.textContent = note.body;
      };
      showSaved(saved.note);
      ui.body.querySelector('[data-draft-title]')!.textContent = draft.values.title || 'Untitled note';
      ui.body.querySelector('[data-draft-text]')!.textContent = draft.values.body;

      const status = doc.createElement('p');
      status.setAttribute('role', 'status');
      status.dataset.noteConflictStatus = '';
      dialog.insertBefore(status, ui.actions);
      const button = (label: string) => {
        const element = doc.createElement('button');
        element.type = 'button'; element.textContent = label;
        return element;
      };
      const retry = button('Reload saved note');
      const copy = button('Save draft as new note');
      const resolve = button('Save resolved note');
      resolve.classList.add('note-conflict-save');
      ui.actions.append(retry, copy, resolve);
      const owner = { current: spec.current, close: () => ui.close() };
      const stillOpen = () => active === owner && ui.alive() && spec.current();
      const draftCurrent = () => store.get(draft.id)?.revision === draft.revision;
      const controls = () => {
        resolve.disabled = saving || loading || !latest;
        copy.disabled = saving || loading;
        ui.cancel.disabled = saving;
        title.readOnly = body.readOnly = saving;
        retry.hidden = Boolean(latest) || loading;
      };
      const refresh = async () => {
        if (!stillOpen() || loading) return;
        latest = undefined; loading = true; controls();
        savedLabel.textContent = 'Last loaded saved note';
        status.textContent = 'Checking the saved note…';
        try {
          const { entity, note_edit_revision } = await get({ kind: 'note', id: original.id });
          if (!stillOpen()) return;
          const revision = entity?._kind === 'note' ? localNoteRevision(entity, note_edit_revision) : undefined;
          if (entity?._kind !== 'note' || !revision || !noteDraftSameIdentity(original, entity) || !spec.editable(entity)) {
            status.textContent = 'The original note is unavailable for editing. You can save the resolved text as a new note.';
            return;
          }
          latest = { note: entity, revision };
          showSaved(entity);
          status.textContent = 'The saved note changed again. Review the latest version before saving. Your edited text is still here.';
        } catch (error) {
          if (stillOpen()) status.textContent = classifyRpcError(error).code === 'not_found'
            ? 'The original note is unavailable for editing. You can save the resolved text as a new note.'
            : 'The latest saved note could not be loaded. Your edited text is still here.';
        } finally {
          loading = false;
          if (stillOpen()) controls();
        }
      };
      const save = async (asCopy: boolean) => {
        const reviewed = latest;
        if (!stillOpen() || saving || loading || !asCopy && !reviewed) return;
        if (!draftCurrent()) {
          status.textContent = 'The recovery draft changed or is unavailable. Reopen the draft to review it again.';
          return;
        }
        if (!body.value.trim()) {
          status.textContent = 'Enter the text you want to save.';
          body.focus();
          return;
        }
        const links = !asCopy && reviewed
          ? resolvedLinks(original.values, draft.values, noteDraftOriginal(reviewed.note).values)
          : draft.values;
        const values: NoteDraftValues = {
          ...links, title: title.value === shownTitle ? initialTitle : title.value,
          body: body.value === shownBody ? initialBody : body.value,
        };
        const { related_contact, related_calendar_event, related_mail_thread, related_project } = values;
        const content = {
          title: values.title, body: values.body, related_contact_ids: related_contact,
          related_calendar_event_ids: related_calendar_event, related_mail_thread_ids: related_mail_thread,
          related_project_ids: related_project,
        };
        const request: WorkEntityUpsertRpcRequest = asCopy
          ? { kind: 'note', source_id: noteSource, idempotency_key: copyKey, ...content }
          : { kind: 'note', id: original.id, expected_revision: reviewed!.revision, ...content };
        saving = true; controls();
        status.textContent = asCopy ? 'Saving a new note…' : 'Saving the resolved note…';
        let confirmed: SavedNote | undefined;
        let refreshNeeded = false;
        try {
          const { entity } = await write(request);
          if (entity._kind === 'note' && entity.source_id === noteSource && entity.connection_id === undefined
            && entity.sync_state === 'live' && entity.deleted_at == null && !entity.pending_write
            && (asCopy ? entity.id === copyId : noteDraftSameIdentity(original, entity))
            && sameNoteDraftValues(noteDraftOriginal(entity).values, values)) confirmed = entity;
          if (!confirmed && stillOpen()) status.textContent = 'Recued could not confirm the saved text. Check Notes before trying again. Your draft is still here.';
        } catch (error) {
          if (stillOpen()) {
            const failure = classifyRpcError(error);
            if (!asCopy && (failure.code === 'conflict' || failure.code === 'not_found')) refreshNeeded = true;
            else status.textContent = failure.copy;
          }
        } finally {
          saving = false;
          if (stillOpen()) controls();
        }
        if (refreshNeeded) { await refresh(); return; }
        if (!confirmed) return;
        const cleared = draftCurrent() && store.remove(draft.id);
        if (stillOpen()) {
          ui.close(confirmed);
          spec.onSaved(confirmed, asCopy, cleared);
        }
      };
      retry.addEventListener('click', () => void refresh());
      copy.addEventListener('click', () => void save(true));
      resolve.addEventListener('click', () => void save(false));
      // A closing review releases its own controls even if a route change
      // occurred while the server was doing the write.
      ui.signal.addEventListener('abort', () => { if (active === owner) active = undefined; }, { once: true });
      void ui.result.then(result => { if (result === null && spec.current()) spec.focus(); });
      active = owner;
      controls();
      ui.show();
      title.focus();
    },
  };
}
