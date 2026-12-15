import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, type NoteAppendApplyRequest, type NoteAppendResult,
  type NoteAppendReview, type NoteAppendReviewRequest, type NoteFilesAddress,
} from '@recued/contracts';
import { noteEditRevision } from './note-edit-revision.js';
import { preapprovalHash } from './preapproval-invocations.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

type AppendDeps = Pick<WorkEntityCrudRpcDeps, 'store' | 'noteFiles' | 'now' | 'dispatchers'>;
const NOTE_SOURCE = RECUED_BUILTIN_SOURCE_ID('note');
const validId = (value: unknown): value is string => typeof value === 'string'
  && value.length > 0 && value.length <= 512 && value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value);

const readAddress = (address: NoteFilesAddress | undefined): NoteFilesAddress => {
  if (!address || !validId(address.note_id) || !Number.isSafeInteger(address.note_created_at) || address.note_created_at < 0) {
    throw new RpcError('bad_request', 'Choose a saved Recued note.', 400);
  }
  return { note_id: address.note_id, note_created_at: address.note_created_at };
};

const readPair = (input: NoteAppendReviewRequest): NoteAppendReviewRequest => {
  const source = readAddress(input?.source), destination = readAddress(input?.destination);
  if (source.note_id === destination.note_id) throw new RpcError('bad_request', 'Choose a different destination note.', 400);
  return { source, destination };
};

const localNote = (store: WorkEntityStore, address: NoteFilesAddress) => {
  const note = store.readNote(address.note_id);
  if (note?.source_id !== NOTE_SOURCE || note.created_at !== address.note_created_at
    || note.connection_id !== undefined || note.sync_state !== 'live' || note.deleted_at != null || note.pending_write) {
    throw new RpcError('not_found', 'One of the saved Recued notes is no longer available.', 404);
  }
  return note;
};

const plan = (deps: AppendDeps, { source, destination }: NoteAppendReviewRequest) => {
  const { store, noteFiles } = deps;
  if (!noteFiles) throw new RpcError('not_configured', 'Appending between saved notes is unavailable on this server.', 503);
  const registration = store.getSource(NOTE_SOURCE);
  if (!registration?.write_capable || registration.source_kind !== 'builtin' || registration.sync_posture === 'read_through') {
    throw new RpcError('not_configured', 'Local Notes is unavailable.', 503);
  }
  const from = localNote(store, source), to = localNote(store, destination);
  const files = noteFiles.planAppendFiles(source, destination);
  const title = (from.title?.trim() || 'Untitled note').replace(/\s+/gu, ' ').replace(/[\\`*_\[\]<>#~&]/gu, '\\$&');
  const href = `#data/note/${encodeURIComponent(from.id).replace(/[()]/gu, part => part === '(' ? '%28' : '%29')}`;
  const section = `## From ${title}\n\n[Open source note](${href})\n\n${from.body}`;
  const review: NoteAppendReview = {
    review_id: preapprovalHash([source, destination, noteEditRevision(from), noteEditRevision(to), section, files.snapshot]),
    destination_title: to.title?.trim() || 'Untitled note',
    section,
    attachments: files.options,
  };
  return { review, destination: to, attachFiles: files.attach };
};

export const reviewNoteAppend = (deps: AppendDeps, input: NoteAppendReviewRequest): NoteAppendReview =>
  deps.store.readSnapshot(() => plan(deps, readPair(input)).review);

export const applyNoteAppend = (deps: AppendDeps, input: NoteAppendApplyRequest): NoteAppendResult => {
  const { source, destination } = readPair(input);
  const { request_id, review_id, attachment_link_ids } = input;
  if (typeof request_id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(request_id)
    || typeof review_id !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(review_id)
    || !Array.isArray(attachment_link_ids) || !attachment_link_ids.every(validId)
    || new Set(attachment_link_ids).size !== attachment_link_ids.length) {
    throw new RpcError('bad_request', 'Review the note and its attachments before appending.', 400);
  }
  const selected = [...attachment_link_ids].sort();
  const result = { note_id: destination.note_id, request_id };
  const written = deps.store.appendSavedNote({
    ...result, request_hash: preapprovalHash([source, destination, review_id, selected]),
  }, () => {
    const current = plan(deps, { source, destination });
    if (current.review.review_id !== review_id) {
      throw new RpcError('resource_changed', 'A note or its attachments changed. Review the append again.', 409);
    }
    return { destination: current.destination, section: current.review.section, attachFiles: () => current.attachFiles(selected) };
  }, deps.now?.());
  if (written) deps.dispatchers.ownerNoteWritten(written.after, written.before);
  return result;
};
