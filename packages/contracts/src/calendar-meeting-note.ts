import type { CalendarFollowUpMeeting, CalendarFollowUpRef } from './calendar-follow-up.js';
import type { Note } from './work-entities.js';

export interface CalendarMeetingNoteGetRequest {
  event: CalendarFollowUpRef;
  open?: true;
}

export interface CalendarMeetingNoteChangeRequest {
  event: CalendarFollowUpRef;
  expected_link_id: string | null;
  note: { id: string; created_at: number } | null;
}

export interface CalendarMeetingNoteView {
  link: { id: string; note: { title: string; has_entry: boolean } | null } | null;
  opened?: { note: Note; revision: string; meeting: CalendarFollowUpMeeting };
}

/** Use the exact saved occurrence as the section link. Its address survives
 * calendar updates that change the date while retaining the occurrence. */
export const calendarMeetingEntryHref = ({ slug, record_id }: Pick<CalendarFollowUpRef, 'slug' | 'record_id'>): string =>
  '#data/calendar/record/' + encodeURIComponent(slug) + '/' + encodeURIComponent(record_id);

export const calendarMeetingEntryOffset = (body: string, href: string): number => {
  const tail = '](<' + href + '>)';
  for (const match of body.matchAll(/^## \[[^\r\n]+/gmu)) {
    if (match[0].trimEnd().endsWith(tail)) return match.index;
  }
  return -1;
};
