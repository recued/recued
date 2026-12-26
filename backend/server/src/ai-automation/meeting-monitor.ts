import {
  calendarMeetingEntryHref, calendarMeetingEntryOffset, collectionSourceFreshnessOf, readNoteChecklist,
  RECUED_BUILTIN_SOURCE_ID, RpcError, type ChatCalendarRefInput,
} from '@recued/contracts';
import type { CalendarStack } from '../collections/calendar/compose.js';
import { storedCalendarFollowUp } from '../collections/calendar/meeting-follow-ups.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { automationRevision } from './check-capability.js';

const fail = (text: string): never => { throw new RpcError('resource_changed',text,409); };
export type MeetingReader = (ref: ChatCalendarRefInput, now: number) => {
  identity: string;
  title: string;
  start: number;
  end: number;
  cancelled: boolean;
  note?: { key: string; title: string; body: string };
};

/** A series note is never the evidence for an entire series. Read only
 * the heading whose link matches the selected occurrence. */
const eventFor = (stack: Pick<CalendarStack,'instances'|'listLive'>, ref:ChatCalendarRefInput, now:number) => {
    const { slug, record_id } = ref;
    const calendar = stack.listLive().find(c => c.slug === slug);
    const instance = stack.instances.get('calendar', slug);
    const incarnation = stack.instances.getIncarnation?.('calendar',slug);
    if (!calendar || calendar.stopped || !incarnation || instance?.adapter_type !== calendar.provider.kind)
      return fail('The selected calendar is unavailable.');
    const row = calendar.table.getByRecordId(record_id);
    if (!row || row.record_id !== record_id || !row.event.calendar_id) return fail('I can’t verify this occurrence.');
    const e = row.event;
    if (calendar.provider.kind !== 'local') {
      const fresh = collectionSourceFreshnessOf(() => calendar.health(), now);
      if (fresh.stale || (now >= e.end_at && calendar.health().last_indexed_at < e.end_at))
        return fail('Refresh the selected calendar to verify the meeting.');
    }
    if (e.is_all_day || !Number.isSafeInteger(e.start_at) || !Number.isSafeInteger(e.end_at)
      || e.end_at <= e.start_at || (e.status !== 'confirmed' && e.status !== 'cancelled'))
      return fail('Choose a confirmed meeting with a start and end time.');
    const identity = automationRevision([slug,incarnation,e.calendar_id,record_id,row.source_id,row.received_at,e.recurring_event_id ?? null]);
    return { slug,row,e,identity,incarnation };
};

/** No title, notes, guest details or reason for the time off pass this boundary. */
export const calendarInterval = (stack:Pick<CalendarStack,'instances'|'listLive'>) =>
  (ref:ChatCalendarRefInput, now:number) => {
    const {e,identity} = eventFor(stack,ref,now);
    if (e.status !== 'confirmed') return fail('Choose a confirmed time.');
    return {identity,start:e.start_at,end:e.end_at};
  };

export const readMeeting = (stack: Pick<CalendarStack,'instances'|'listLive'>, work: WorkEntityStore): MeetingReader =>
  (ref, now) => {
    const {slug,row,e,identity,incarnation} = eventFor(stack,ref,now);
    const result = { identity, title:e.summary.trim() || 'Meeting', start:e.start_at, end:e.end_at, cancelled:e.status === 'cancelled' };
    if (result.cancelled) return result;
    const recurring = storedCalendarFollowUp(slug,row,incarnation);
    if (!recurring) {
      if (e.recurring_event_id || row.blob_hash || !row.body_inline?.trim()) return result;
      return { ...result, note: { key:identity, title:'Notes in this calendar event', body:row.body_inline } };
    }
    const link = work.calendarMeetingNotes.read(recurring.event.series_key);
    const note = link && work.readNote(link.note_id);
    if (!note || !link || note.created_at !== link.note_created_at || note.deleted_at != null || note.connection_id
      || note.source_id !== RECUED_BUILTIN_SOURCE_ID('note') || note.pending_write || note.sync_state !== 'live') return result;
    const href = calendarMeetingEntryHref(ref);
    const offset = calendarMeetingEntryOffset(note.body,href);
    if (offset === -1) return result;
    const rest = note.body.slice(offset).split('\n').slice(1).join('\n');
    if (calendarMeetingEntryOffset(rest,href) !== -1) return fail('There is more than one entry for this meeting.');
    const body = rest.split(/^#{1,2}\s/mu)[0]!.trim();
    if (!body) return result;
    return { ...result, note:{ key:automationRevision([link.id,note.id,note.created_at]), title:note.title || 'Meeting note', body } };
  };

export const meetingCandidates = (text: string) => {
  if (text.length > 50_000) return fail('Review this long note directly.');
  const items = readNoteChecklist(text).filter(item => !item.checked && !item.task_id);
  if (items.length > 50) return fail('Review all open items in the meeting note.');
  return items.map(item => item.text);
};
