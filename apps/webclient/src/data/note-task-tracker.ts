import {
  NOTE_TASK_BATCH_LIMIT, RpcError, readNoteChecklist,
  type Note, type NoteTaskStatus, type NoteTaskTrackingAddress, type NoteTaskTrackingApply,
  type NoteTaskTrackingResult, type NoteTaskTrackingReview,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface NoteTaskTrackingCallers {
  review(input: NoteTaskTrackingAddress): Promise<NoteTaskTrackingReview>;
  apply(input: NoteTaskTrackingApply): Promise<NoteTaskTrackingResult>;
}

const addressOf = (note: Note): NoteTaskTrackingAddress => ({ note_id: note.id, note_created_at: note.created_at });

const reviewChecklist = (doc: Document, calls: NoteTaskTrackingCallers, address: NoteTaskTrackingAddress, signal: AbortSignal) => {
  const ui = createFilePickerDialog<NoteTaskTrackingResult>(doc, 'Track checklist items as tasks', signal);
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const choices = doc.createElement('fieldset');
  const legend = doc.createElement('legend');
  legend.textContent = 'Checklist items';
  choices.hidden = true;
  ui.body.append(status, error, choices);
  const apply = doc.createElement('button');
  apply.type = 'button';
  apply.textContent = 'Create tasks';
  apply.disabled = true;
  const refresh = doc.createElement('button');
  refresh.type = 'button';
  refresh.textContent = 'Refresh review';
  refresh.hidden = true;
  ui.actions.append(refresh, apply);

  const selected = new Set<number>();
  let review: NoteTaskTrackingReview | undefined;
  let saving = false;
  let busy = false;
  let inputs: Array<{ input: HTMLInputElement; line: number }> = [];

  const update = () => {
    apply.disabled = busy || !review?.can_create || selected.size === 0;
    apply.textContent = saving ? 'Creating tasks…' : selected.size === 1 ? 'Create task' : 'Create tasks';
    ui.cancel.disabled = saving;
    choices.disabled = busy;
    for (const { input, line } of inputs) {
      input.disabled = selected.size >= NOTE_TASK_BATCH_LIMIT && !selected.has(line);
    }
    if (review?.available.length && review.can_create) {
      status.textContent = selected.size ? `${selected.size} selected` : 'Choose the items to create as Recued tasks.';
    }
  };
  const showError = (failure: unknown) => {
    error.textContent = humanizeRpcError(failure);
    error.hidden = false;
    refresh.hidden = false;
  };
  const load = async () => {
    if (busy) return;
    busy = true;
    review = undefined;
    selected.clear();
    choices.hidden = true;
    error.hidden = true;
    refresh.hidden = true;
    status.textContent = 'Reading checklist…';
    update();
    try {
      const current = await calls.review(address);
      if (!ui.alive()) return;
      review = current;
      inputs = [];
      choices.replaceChildren(legend);
      const counts = new Map<string, number>();
      for (const { title } of current.available) counts.set(title, (counts.get(title) ?? 0) + 1);
      for (const item of current.available) {
        const label = doc.createElement('label');
        const input = doc.createElement('input');
        input.type = 'checkbox';
        input.addEventListener('change', () => {
          if (input.checked) selected.add(item.line);
          else selected.delete(item.line);
          update();
        });
        const title = (counts.get(item.title) ?? 0) > 1 ? `${item.title} · line ${item.line + 1}` : item.title;
        label.append(input, title);
        choices.append(label);
        inputs.push({ input, line: item.line });
      }
      choices.hidden = !inputs.length || !current.can_create;
      if (choices.hidden) status.textContent = current.can_create
        ? 'All checklist items are already checked or tracked.'
        : 'A writable Recued task source is needed to track these items.';
    } catch (failure) {
      if (ui.alive()) { status.textContent = ''; showError(failure); }
    } finally {
      busy = false;
      if (ui.alive()) update();
    }
  };
  refresh.addEventListener('click', () => { void load(); });
  apply.addEventListener('click', () => {
    if (busy || !review?.can_create || !selected.size) return;
    const input: NoteTaskTrackingApply = { ...address, revision: review.revision, lines: [...selected].sort((a, b) => a - b) };
    busy = saving = true;
    error.hidden = true;
    refresh.hidden = true;
    update();
    void calls.apply(input).then(result => {
      if (ui.alive()) ui.close(result);
    }, failure => {
      if (!ui.alive()) return;
      showError(failure);
      if (failure instanceof RpcError && failure.code === 'resource_changed') review = undefined;
    }).finally(() => {
      busy = saving = false;
      if (ui.alive()) update();
    });
  });
  ui.show();
  if (ui.alive()) void load();
  return ui.result;
};

export const createNoteTaskTracker = (doc: Document, calls: NoteTaskTrackingCallers | undefined, changed: () => void) => {
  let current: Note | null = null;
  let available = false;
  let hasLinks = false;
  let tracked: Readonly<Record<string, NoteTaskStatus>> = {};
  let failed = false;
  let sequence = 0;
  let dialog: AbortController | undefined;
  const refresh = () => {
    if (!calls || !current || !hasLinks) return;
    const generation = ++sequence;
    failed = false;
    void calls.review(addressOf(current)).then(result => {
      if (sequence !== generation) return;
      tracked = result.tracked;
      changed();
    }, () => {
      if (sequence !== generation) return;
      tracked = {};
      failed = true;
      changed();
    });
  };
  const sync = (note: Note | null) => {
    if (!calls || note === current) return;
    dialog?.abort();
    current = note;
    sequence++;
    const items = note ? readNoteChecklist(note.body) : [];
    available = items.some(item => !item.checked && !item.task_id);
    hasLinks = items.some(item => item.task_id !== undefined);
    tracked = {};
    failed = false;
    refresh();
  };
  return {
    sync, refresh,
    view: (editable: boolean) => current ? { can_create: editable && available, tracked, failed } : undefined,
    async open() {
      if (!calls || !current || !available || dialog) return null;
      const active = new AbortController();
      dialog = active;
      try { return await reviewChecklist(doc, calls, addressOf(current), active.signal); }
      finally { if (dialog === active) dialog = undefined; }
    },
    dispose: () => sync(null),
  };
};
