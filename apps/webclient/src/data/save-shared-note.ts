import {
  NOTE_TITLE_MAX,
  RECUED_BUILTIN_SOURCE_ID,
  workEntityIdFromIdempotencyKey,
  type NoteCreateInput,
  type ServerRpcRegistry,
  type WorkEntityUpsertRpcResponse,
} from '@recued/contracts';
import type { ShareDestination } from '../storage/share-target-draft.js';
import { SHARED_NOTE_TEXT_MAX, sharedNoteBody, type SharedNoteAppendTarget, type SharedNoteDraft, type SharedNoteEdits, type SharedNoteStore } from './shared-note-draft.js';

type SharedAppendRpc = ServerRpcRegistry['work_entity.note.shared_append'];
type SharedNoteSaveResult = { noteId: string }
  | { state: 'note_changed' | 'note_unavailable'; draft: SharedNoteDraft };

export const createSharedNoteActions = (opts: {
  store: SharedNoteStore;
  locks: LockManager;
  destination: () => ShareDestination;
  assertDestination: () => Promise<void>;
  supportsSave: () => Promise<boolean>;
  create: (input: { kind: 'note' } & NoteCreateInput) => Promise<WorkEntityUpsertRpcResponse>;
  notePicker: {
    sources: () => Promise<ServerRpcRegistry['work_entity.source.list']['response']>;
    search: (input: ServerRpcRegistry['work_entity.search']['request']) => Promise<ServerRpcRegistry['work_entity.search']['response']>;
    get: (input: { kind: 'note'; id: string }) => Promise<ServerRpcRegistry['work_entity.get']['response']>;
  };
  append: (input: SharedAppendRpc['request']) => Promise<SharedAppendRpc['response']>;
}) => {
  const { store, locks } = opts;
  const sourceId = RECUED_BUILTIN_SOURCE_ID('note');
  const destination = (appending = false): ShareDestination => {
    const binding = opts.destination();
    // Older tabs recognize a create-only scope and leave a pending append alone.
    return appending ? { ...binding, scope: JSON.stringify(['append', binding.scope]) } : binding;
  };
  return {
    store,
    destination,
    notePicker: {
      ...opts.notePicker,
      sources: async () => {
        await opts.assertDestination();
        const reply = await opts.notePicker.sources();
        if (!reply.note_shared_append_available) throw new Error('Update this Recued server to append shared items to existing notes.');
        return reply;
      },
    },
    edit: (id: string, edits: SharedNoteEdits) => store.update(id, current => (
      current.destination ? current : { ...current, ...edits }
    )),
    discard: (id: string) => locks.request(store.lockName, () => store.discard(id)),
    save: (id: string, edits: SharedNoteEdits, appendTo?: SharedNoteAppendTarget) => locks.request(store.lockName, async (): Promise<SharedNoteSaveResult> => {
      const binding = destination(appendTo !== undefined);
      await opts.assertDestination();
      if (!appendTo && !await opts.supportsSave()) throw new Error('Update this Recued server to save shared notes.');
      const draft = await store.update(id, current => {
        if (current.destination) {
          if (current.destination.scope !== binding.scope) {
            throw new Error('Switch to ' + current.destination.label + ' to retry this save.');
          }
          if (current.title !== edits.title || current.text !== edits.text
            || current.appendTo?.id !== appendTo?.id || current.appendTo?.revision !== appendTo?.revision) {
            throw new Error('Another tab started saving this note. Review the version it submitted before retrying.');
          }
          return current;
        }
        const { appendTo: _previousTarget, ...content } = current;
        const next = { ...content, ...edits, destination: binding, ...(appendTo ? { appendTo } : {}) };
        const body = sharedNoteBody(next);
        if (!body.trim()) throw new Error('Add some text before saving.');
        if (next.title.length > NOTE_TITLE_MAX || body.length > SHARED_NOTE_TEXT_MAX) {
          throw new Error('Shorten the title or text before saving.');
        }
        return next;
      });

      // Retry the checkpointed request on the same pairing after a lost reply.
      await opts.assertDestination();
      if (draft.appendTo) {
        const target = draft.appendTo;
        const result = await opts.append({ id: target.id, request_id: draft.id, expected_revision: target.revision, body: sharedNoteBody(draft) });
        if (result?.id !== target.id || result.request_id !== draft.id) throw new Error('The server could not confirm this append.');
        if (result.state === 'note_changed' || result.state === 'note_unavailable') {
          // The server checked for an earlier success before asking for review.
          const retryDraft = await store.update(id, ({ destination: _destination, ...content }) => content);
          return { state: result.state, draft: retryDraft };
        }
        if (result.state !== 'appended') throw new Error('The server could not confirm this append.');
        await store.discard(id);
        return { noteId: target.id };
      }
      const key = 'share-note:' + draft.id;
      const { entity } = await opts.create({
        kind: 'note',
        source_id: sourceId,
        idempotency_key: key,
        ...(draft.title.trim() ? { title: draft.title.trim() } : {}),
        body: sharedNoteBody(draft),
      });
      if (entity._kind !== 'note' || entity.id !== workEntityIdFromIdempotencyKey('note', key)
        || entity.source_id !== sourceId || entity.sync_state !== 'live' || entity.deleted_at !== undefined) {
        throw new Error('The server could not confirm this save.');
      }
      await store.discard(id);
      return { noteId: entity.id };
    }),
  };
};

export type SharedNoteActions = ReturnType<typeof createSharedNoteActions>;
