import { NOTE_TITLE_MAX } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { serializeShellRoute } from '../shell/route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { createSelectionNotePicker } from './selection-note-picker.js';
import type { SharedNoteActions } from './save-shared-note.js';
import { SHARED_NOTE_TEXT_MAX, type SharedNoteAppendTarget, type SharedNoteDraft, type SharedNoteLaunch, type SharedNoteProblem } from './shared-note-draft.js';

const problems: Record<SharedNoteProblem, string> = {
  invalid: 'Share text or an HTTP or HTTPS link.',
  'too-long': 'Share a shorter passage or link.',
  storage: 'This browser could not keep the shared item. Free up space or try sharing again.',
};

export const createSharedNoteReview = (opts: {
  document: Document;
  actions: SharedNoteActions;
  launch?: SharedNoteLaunch;
  onCloseLaunch: () => void;
  onSaved: () => void;
}) => {
  const { document: doc, actions } = opts;
  const notePicker = createSelectionNotePicker({ document: doc, ...actions.notePicker });
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'data-button';
  trigger.textContent = 'Review shared note';
  let host: Element | null = null;
  let draft: SharedNoteDraft | undefined;
  let launch = opts.launch;
  let dialog: ReturnType<typeof createFilePickerDialog<never>> | undefined;
  let disposed = false;
  let busy = false;

  const showTrigger = (): void => {
    if (draft && host) {
      if (trigger.parentNode !== host) host.append(trigger);
    } else {
      trigger.remove();
    }
  };

  const open = (initial?: SharedNoteDraft, message = ''): void => {
    if (!host?.isConnected || disposed || dialog) return;
    const ui = createFilePickerDialog<never>(doc, 'Review shared note');
    dialog = ui;
    ui.cancel.textContent = 'Close';
    ui.body.innerHTML = REVIEW_MARKUP;
    const fields = ui.body.querySelector<HTMLElement>('.shared-note-fields')!;
    const title = fields.querySelector<HTMLInputElement>('input')!;
    const text = fields.querySelector<HTMLTextAreaElement>('textarea')!;
    const source = fields.querySelector<HTMLElement>('[data-shared-note-url]')!;
    const target = ui.body.querySelector<HTMLElement>('[data-shared-note-target]')!;
    const status = ui.body.querySelector<HTMLElement>('[role=status]')!;
    title.maxLength = NOTE_TITLE_MAX;
    text.maxLength = SHARED_NOTE_TEXT_MAX;
    const titleLabel = title.closest('label')!;
    const choose = doc.createElement('button');
    choose.type = 'button';
    const useNew = doc.createElement('button');
    useNew.type = 'button';
    useNew.textContent = 'Use new note';
    const destinations = doc.createElement('div');
    destinations.append(choose, useNew);
    target.after(destinations);

    const discard = doc.createElement('button');
    discard.type = 'button';
    discard.textContent = 'Discard';
    const save = doc.createElement('button');
    save.type = 'button';
    save.setAttribute('data-shared-note-save', '');
    ui.actions.append(discard);

    let shown = initial;
    let appendTo: SharedNoteAppendTarget | undefined = initial?.appendTo;
    let reviewRequired = initial?.appendTo !== undefined && initial.destination === undefined;
    let retry = false;
    const paint = (): void => {
      const pending = shown?.destination !== undefined;
      const liveDestination = actions.destination(appendTo !== undefined);
      const destination = shown?.destination ?? liveDestination;
      const wrongServer = pending && destination.scope !== liveDestination.scope;
      fields.hidden = target.hidden = discard.hidden = !shown;
      destinations.hidden = !shown || pending;
      useNew.hidden = !appendTo;
      choose.textContent = reviewRequired ? 'Choose a note again' : appendTo ? 'Change note' : 'Append to existing note';
      titleLabel.hidden = appendTo !== undefined;
      title.readOnly = text.readOnly = pending || busy;
      choose.disabled = useNew.disabled = ui.cancel.disabled = discard.disabled = busy;
      save.hidden = !shown || wrongServer;
      save.disabled = busy || reviewRequired;
      save.textContent = pending || retry ? 'Retry' : appendTo ? 'Append to note' : 'Save note';
      target.textContent = wrongServer
        ? 'Switch to ' + destination.label + ' to retry this save.'
        : (appendTo ? 'Append to ' + appendTo.title : 'Save to Notes') + ' on ' + destination.label;
    };
    const display = (current: SharedNoteDraft | undefined, retrySave = false): void => {
      shown = current;
      retry = retrySave;
      if (current?.destination) appendTo = current.appendTo;
      if (current) {
        title.value = current.title;
        text.value = current.text;
        source.textContent = current.url ?? '';
        (source.parentElement as HTMLElement).hidden = !current.url;
      }
      paint();
    };
    display(initial);
    status.textContent = message || (initial?.destination ? 'Retry the previous save or discard this browser draft.'
      : reviewRequired ? 'Choose the destination note again before appending.' : '');

    choose.addEventListener('click', () => {
      if (busy || !shown || shown.destination) return;
      void notePicker.open(() => ui.alive() && !!host?.isConnected, { localOnly: true, existingOnly: true }).then(destination => {
        if (!ui.alive() || !destination?.existing) return;
        const { note, revision } = destination.existing;
        appendTo = { id: note.id, title: note.title || 'Untitled note', revision };
        reviewRequired = retry = false;
        status.textContent = '';
        paint();
        save.focus({ preventScroll: true });
      });
    });
    useNew.addEventListener('click', () => {
      appendTo = undefined;
      reviewRequired = retry = false;
      status.textContent = '';
      paint();
      title.focus({ preventScroll: true });
    });

    const values = () => ({ title: title.value, text: text.value });
    let pendingEdit = Promise.resolve();
    fields.addEventListener('input', () => {
      if (!initial || busy) return;
      const edits = values();
      pendingEdit = pendingEdit.then(async () => { await actions.edit(initial.id, edits); }).catch(() => {
        if (ui.alive() && !busy) status.textContent = 'Could not keep these edits on this device.';
      });
    });

    const finish = (text: string, noteId?: string): void => {
      draft = undefined;
      showTrigger();
      if (!ui.alive()) return;
      display(undefined);
      status.textContent = text;
      if (!noteId) {
        ui.cancel.disabled = false;
        ui.cancel.focus();
        return;
      }
      const link = doc.createElement('a');
      link.href = serializeShellRoute('data', 'note', noteId);
      link.textContent = 'Open note';
      link.setAttribute('data-shared-note-open', '');
      ui.actions.append(link);
      link.focus();
    };

    const run = async (action: 'save' | 'discard'): Promise<void> => {
      if (!initial || busy || (action === 'save' && reviewRequired)) return;
      busy = true;
      // Snapshot the text before locking the inputs. The same values are sent
      // even if another tab saved an edit while this dialog was open.
      const edits = values();
      const selection = appendTo;
      status.textContent = action === 'save' ? selection ? 'Appending to note…' : 'Saving note…' : 'Discarding…';
      status.focus();
      paint();
      try {
        await pendingEdit;
        if (action === 'save') {
          const result = await actions.save(initial.id, edits, selection);
          if ('noteId' in result) {
            finish(selection ? 'Appended to note.' : 'Saved to Notes.', result.noteId);
            if (!disposed) opts.onSaved();
          } else {
            draft = result.draft;
            if (!ui.alive()) return;
            reviewRequired = true;
            display(result.draft);
            status.textContent = (result.state === 'note_changed' ? 'This note changed.' : 'This note is no longer available.')
              + ' Choose a note again. Your draft is still on this device.';
            status.focus();
          }
        } else {
          await actions.discard(initial.id);
          finish('Draft removed from this browser.');
        }
      } catch (error) {
        const latest = await actions.store.read().catch(() => draft);
        if (latest?.id !== initial.id) {
          finish('This shared item is no longer waiting.');
        } else if (ui.alive()) {
          draft = latest;
          display(latest.destination ? latest : { ...latest, ...edits }, action === 'save');
          status.textContent = humanizeRpcError(error) + ' The draft is still on this device.';
          status.focus();
        }
      } finally {
        busy = false;
        if (ui.alive()) paint();
      }
    };
    discard.addEventListener('click', () => { void run('discard'); });
    save.addEventListener('click', () => { void run('save'); });
    void ui.result.then(() => {
      if (dialog !== ui) return;
      notePicker.reset();
      dialog = undefined;
      if (host && !disposed) {
        opts.onCloseLaunch();
        if (trigger.isConnected) trigger.focus();
      }
    });
    ui.show();
    ui.actions.append(save);
    status.focus({ preventScroll: true });
  };

  const refresh = async (initial?: SharedNoteLaunch, requested = false): Promise<void> => {
    try {
      draft = await actions.store.read();
    } catch {
      if (initial || requested) open(undefined, problems.storage);
      return;
    }
    if (disposed) return;
    showTrigger();
    if (!initial && !requested) return;
    if (initial && 'problem' in initial) open(undefined, problems[initial.problem]);
    else if (!draft || (initial && draft.id !== initial.id)) open(undefined, 'There is no shared note waiting for this request.');
    else open(draft, initial?.occupied ? 'Finish or discard the note already waiting before sharing another.' : '');
  };

  trigger.addEventListener('click', () => { if (!busy) void refresh(undefined, true); });
  return {
    attach(next: Element | null): void {
      const enteringNotes = next !== null && host === null;
      host = next;
      showTrigger();
      if (!host) dialog?.close();
      if (enteringNotes) {
        const arrival = launch;
        launch = undefined;
        void refresh(arrival);
      }
    },
    dispose(): void {
      disposed = true;
      trigger.remove();
      dialog?.close();
    },
  };
};

const REVIEW_MARKUP = `
  <style>
    [data-chat-file-picker] .shared-note-fields { display:grid; gap:12px; }
    [data-chat-file-picker] .shared-note-fields label { display:grid; gap:4px; min-width:0; }
    .shared-note-fields :is(input, textarea) {
      box-sizing:border-box; width:100%; min-height:44px; padding:8px; border:1px solid var(--border);
      border-radius:var(--wc-radius,8px); background:var(--surface); color:var(--fg); font:inherit;
    }
    .shared-note-fields textarea { resize:vertical; }
    .shared-note-fields p { margin:0; }
    [data-chat-file-picker] button[data-shared-note-save],
    [data-chat-file-picker] [data-shared-note-open] {
      background:var(--accent); color:var(--on-accent); border:1px solid var(--accent);
    }
    [data-chat-file-picker] [data-shared-note-open] {
      padding:8px 12px; border-radius:6px; text-decoration:none;
    }
  </style>
  <p data-shared-note-target></p>
  <p role="status" tabindex="-1"></p>
  <div class="shared-note-fields">
    <label>Title <input type="text"></label>
    <label>Note text <textarea rows="6"></textarea></label>
    <p>Source link <span data-shared-note-url></span></p>
  </div>`;
