import { createHash } from 'node:crypto';
import {
  NOTE_TASK_BATCH_LIMIT, NOTE_TITLE_MAX, RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_TITLE_MAX, readNoteChecklist,
  type Note, type NoteChecklistItem, type NoteChecklistStartRequest, type NoteTaskStatus, type NoteTaskTrackingAddress,
  type NoteTaskTrackingApply, type NoteTaskTrackingResult, type NoteTaskTrackingReview,
} from '@recued/contracts';
import { noteEditRevision } from './note-edit-revision.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import type { createWorkEntityDispatchers } from './work-entity-ingredients.js';

const NOTE_SOURCE = RECUED_BUILTIN_SOURCE_ID('note');
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');

const writable = (store: WorkEntityStore, kind: 'note' | 'task'): boolean => {
  const source = store.getSource(RECUED_BUILTIN_SOURCE_ID(kind));
  return source?.source_kind === 'builtin' && source.top_tier_kind === kind
    && source.write_capable && source.sync_posture !== 'read_through';
};

const validAddress = (address: NoteTaskTrackingAddress): boolean => typeof address?.note_id === 'string'
  && address.note_id.length > 0 && address.note_id.length <= 2048
  && Number.isSafeInteger(address.note_created_at) && address.note_created_at >= 0;

const readNote = (store: WorkEntityStore, address: NoteTaskTrackingAddress): Note => {
  if (!validAddress(address)) {
    throw new RpcError('bad_request', 'Open a saved note before tracking its checklist.', 400);
  }
  const note = store.readNote(address.note_id);
  if (note?.source_id !== NOTE_SOURCE || note.created_at !== address.note_created_at
    || note.connection_id !== undefined || note.sync_state !== 'live' || note.pending_write || note.deleted_at != null) {
    throw new RpcError('not_found', 'This Recued note is no longer available.', 404);
  }
  return note;
};

const titleFor = (item: NoteChecklistItem): string =>
  item.text.slice(0, TASK_TITLE_MAX).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();

export const readNoteTaskTracking = (store: WorkEntityStore, address: NoteTaskTrackingAddress): NoteTaskTrackingReview =>
  store.readSnapshot(() => {
    const note = readNote(store, address);
    const available = [];
    const tracked: Record<string, NoteTaskStatus> = {};
    for (const item of readNoteChecklist(note.body)) {
      if (item.task_id) {
        if (Object.hasOwn(tracked, item.task_id)) continue;
        const task = store.readTask(item.task_id);
        tracked[item.task_id] = task?.source_id === TASK_SOURCE && task.sync_state === 'live' && task.deleted_at == null && !task.pending_write
          ? task.done ? 'done' : 'open' : 'unavailable';
      } else if (!item.checked) {
        available.push({ line: item.line, title: titleFor(item) });
      }
    }
    return { revision: noteEditRevision(note), can_create: writable(store, 'note') && writable(store, 'task'), available, tracked };
  });

const changed = (): never => {
  throw new RpcError('resource_changed', 'The note or its checklist changed. Refresh the review before creating tasks.', 409);
};

const taskIdFor = (address: NoteTaskTrackingAddress, revision: string, line: number): string =>
  `note-item-${createHash('sha256').update(JSON.stringify([address.note_id, address.note_created_at, revision, line])).digest('hex')}`;

const taskFor = (id: string, noteId: string, item: NoteChecklistItem) => ({
  id, source_id: TASK_SOURCE, title: titleFor(item),
  body: `Note: #data/note/${encodeURIComponent(noteId)}`,
});

const taskLink = (id: string): string => ` [Task](#data/task/${id})`;

const validSelection = (args: NoteTaskTrackingApply): boolean =>
  typeof args?.revision === 'string' && /^[a-f0-9]{64}$/u.test(args.revision)
  && Array.isArray(args.lines) && args.lines.length <= NOTE_TASK_BATCH_LIMIT
  && args.lines.every(line => Number.isSafeInteger(line) && line >= 0) && new Set(args.lines).size === args.lines.length;

export const applyNoteTaskTracking = (
  { store, dispatchers, now }: { store: WorkEntityStore; dispatchers: ReturnType<typeof createWorkEntityDispatchers>; now?: () => number },
  args: NoteTaskTrackingApply,
): NoteTaskTrackingResult => {
  if (!validSelection(args) || args.lines.length === 0) {
    throw new RpcError('bad_request', `Review and select up to ${NOTE_TASK_BATCH_LIMIT} checklist items.`, 400);
  }
  const saved = store.writeNoteTasks(() => {
    const note = readNote(store, args);
    const items = readNoteChecklist(note.body);
    const requests = args.lines.map(line => ({ line, id: taskIdFor(args, args.revision, line) }));
    if (noteEditRevision(note) !== args.revision) {
      // A lost response can be retried even after the anchored lines moved.
      // The identifiers are tied to the reviewed revision and source lines.
      const linked = new Set(items.map(item => item.task_id));
      if (requests.every(({ id }) => linked.has(id))) return { prior: note, body: note.body, tasks: [] };
      return changed();
    }
    if (!writable(store, 'note') || !writable(store, 'task')) {
      throw new RpcError('not_configured', 'A writable Recued note and task source are needed to track checklist items.', 409);
    }
    const byLine = new Map(items.map(item => [item.line, item]));
    // Preserve every other byte, including existing Markdown hard breaks and
    // the note's original line endings.
    const bodyParts = note.body.split(/(\r\n|\n|\r)/u);
    const tasks = requests.map(({ id, line }) => {
      const item = byLine.get(line);
      if (!item || item.checked || item.task_id) return changed();
      const position = line * 2;
      bodyParts[position] = bodyParts[position]!.replace(/[ \t]*$/u, spaces => `${taskLink(id)}${spaces}`);
      return taskFor(id, note.id, item);
    });
    return { prior: note, body: bodyParts.join(''), tasks };
  }, now?.());
  if (saved.tasks.length) {
    dispatchers.ownerNoteWritten(saved.note, saved.prior);
    for (const task of saved.tasks) dispatchers.ownerTaskWritten(task);
  }
  return { note: saved.note, task_count: args.lines.length };
};

export const startNoteChecklist = (
  { store, dispatchers, now }: { store: WorkEntityStore; dispatchers: ReturnType<typeof createWorkEntityDispatchers>; now?: () => number },
  args: NoteChecklistStartRequest,
): NoteTaskTrackingResult => {
  const title = typeof args?.title === 'string' ? args.title.trim() : '';
  if (!validAddress(args) || !validSelection(args) || !title || title.length > NOTE_TITLE_MAX
    || typeof args.request_id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(args.request_id)) {
    throw new RpcError('bad_request', 'Review the source checklist and give the new checklist a title.', 400);
  }
  const selected = new Set(args.lines);
  const time = now?.() ?? Date.now();
  const hash = createHash('sha256').update(JSON.stringify([
    args.note_id, args.note_created_at, args.revision, title, [...selected].sort((a, b) => a - b),
  ])).digest('hex');
  const saved = store.createNoteChecklist(args.request_id, hash, id => {
    const source = readNote(store, args);
    if (noteEditRevision(source) !== args.revision) {
      throw new RpcError('resource_changed', 'The source checklist changed. Open Duplicate note again to review it.', 409);
    }
    const items = readNoteChecklist(source.body);
    if (!items.length) throw new RpcError('bad_request', 'Choose a note with a checklist.', 400);
    if (!writable(store, 'note') || (selected.size && !writable(store, 'task'))) {
      throw new RpcError('not_configured', 'A writable Recued source is needed to save this checklist and its tasks.', 409);
    }
    const tasks: ReturnType<typeof taskFor>[] = [];
    const steps = items.map(item => {
      const text = `- [ ] ${item.text}`;
      if (!selected.has(item.line)) return text;
      const taskId = taskIdFor({ note_id: id, note_created_at: time }, args.revision, item.line);
      tasks.push(taskFor(taskId, id, item));
      return text + taskLink(taskId);
    });
    if (tasks.length !== selected.size) throw new RpcError('bad_request', 'Choose tasks from the reviewed checklist.', 400);
    const sourcePath = encodeURIComponent(source.id).replaceAll('(', '%28').replaceAll(')', '%29');
    return { title, body: [`[Source checklist](#data/note/${sourcePath})`, '', ...steps].join('\n'), tasks };
  }, time);
  if (saved.created) {
    dispatchers.ownerNoteWritten(saved.note);
    for (const task of saved.tasks) dispatchers.ownerTaskWritten(task);
  }
  return { note: saved.note, task_count: selected.size };
};
