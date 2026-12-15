import {
  calendarMeetingEntryHref, calendarMeetingEntryOffset, RECUED_BUILTIN_SOURCE_ID, RpcError,
  type CalendarMeetingNoteChangeRequest, type CalendarMeetingNoteGetRequest, type CalendarMeetingNoteView, type Note,
} from '@recued/contracts';
import { readCalendarFollowUpRef, type StoredCalendarFollowUp } from './collections/calendar/meeting-follow-ups.js';
import { noteEditRevision } from './note-edit-revision.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

type Deps = Pick<WorkEntityCrudRpcDeps, 'store' | 'calendarFollowUp'>;

const readMeeting = ({ calendarFollowUp }: Deps, event: unknown): StoredCalendarFollowUp => {
  const ref = readCalendarFollowUpRef(event);
  if (!ref) throw new RpcError('bad_request', 'Choose a saved recurring meeting.', 400);
  if (!calendarFollowUp) throw new RpcError('not_configured', 'Meeting notes are unavailable here.', 503);
  const meeting = calendarFollowUp(ref);
  if (!meeting) throw new RpcError('resource_changed', 'The meeting or its series changed. Reopen the event.', 409);
  return meeting;
};

const currentNote = (store: WorkEntityStore, id: string, createdAt: number): Note | null => {
  const note = store.readNote(id);
  if (!note || note.created_at !== createdAt || note.source_id !== RECUED_BUILTIN_SOURCE_ID('note')
    || note.connection_id !== undefined || note.deleted_at != null || note.sync_state !== 'live' || note.pending_write) return null;
  const source = store.getSource(note.source_id);
  return source?.source_kind === 'builtin' && source.top_tier_kind === 'note'
    && source.write_capable && source.sync_posture !== 'read_through' ? note : null;
};

const describe = (store: WorkEntityStore, meeting: StoredCalendarFollowUp, open = false): CalendarMeetingNoteView => {
  const link = store.calendarMeetingNotes.read(meeting.event.series_key);
  if (!link) return { link: null };
  const note = currentNote(store, link.note_id, link.note_created_at);
  return {
    link: { id: link.id, note: note ? {
      title: note.title?.trim() || 'Untitled note',
      has_entry: calendarMeetingEntryOffset(note.body, calendarMeetingEntryHref(meeting.event)) !== -1,
    } : null },
    ...(open && note ? { opened: { note, revision: noteEditRevision(note), meeting: meeting.meeting } } : {}),
  };
};

export const readCalendarMeetingNote = (deps: Deps, args: CalendarMeetingNoteGetRequest): CalendarMeetingNoteView =>
  describe(deps.store, readMeeting(deps, args?.event), args.open === true);

export const changeCalendarMeetingNote = (deps: Deps, args: CalendarMeetingNoteChangeRequest): CalendarMeetingNoteView => {
  const expected = args?.expected_link_id;
  const target = args?.note;
  if ((expected !== null && (typeof expected !== 'string' || !/^[0-9a-f-]{36}$/u.test(expected))) ||
    (target !== null && (!target || typeof target.id !== 'string' || !target.id.trim() || target.id.length > 4096
      || !Number.isSafeInteger(target.created_at) || target.created_at < 0))) {
    throw new RpcError('bad_request', 'Choose an available Recued note and its current link.', 400);
  }
  const meeting = readMeeting(deps, args.event);
  deps.store.calendarMeetingNotes.change(expected, target, () => {
    const checked = readMeeting(deps, args.event);
    if (target && !currentNote(deps.store, target.id, target.created_at)) {
      throw new RpcError('resource_changed', 'The note is no longer available. Choose another Recued note.', 409);
    }
    return checked.event.series_key;
  });
  return describe(deps.store, meeting);
};
