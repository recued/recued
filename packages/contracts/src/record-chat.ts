/** D-408 slice 3 — one lasting Chat per record. "Chat about this" on a contact, a calendar event, a project, a booking
 *  or a commitment reopens that record's Chat, as an email reopens its thread's Chat, instead of a new Chat each time.
 *  The link is the record's identity and a Chat id; the Chat owns its own history. */

export type RecordChatKind = 'contact' | 'calendar_event' | 'project' | 'booking' | 'commitment';
export type RecordChatRef =
  | { kind: 'contact'; id: string }
  /** An occurrence in one calendar. `incarnation` names that enrollment of the calendar, so a calendar connected again
   *  under the same name does not inherit another account's Chats. */
  | { kind: 'calendar_event'; slug: string; record_id: string; incarnation?: string }
  | { kind: 'project' | 'booking' | 'commitment'; id: string };
export interface RecordChatRequest { record: RecordChatRef }
export interface RecordChatOpenResult { chat_session_id: string; has_messages: boolean }
export type RecordChatStatus = { state: 'none' } | { state: 'linked'; chat_session_id: string; has_messages: boolean };

const ID_MAX = 2048;
const text = (value: unknown, max = ID_MAX): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value) ? value : undefined;

/** The record a request names, checked: each field present, bounded and free of control characters. */
export const recordChatRefOf = (value: unknown): RecordChatRef | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.kind === 'calendar_event') {
    const slug = text(row.slug, 256), record_id = text(row.record_id);
    const incarnation = row.incarnation === undefined ? undefined : text(row.incarnation, 256);
    if (!slug || !record_id || (row.incarnation !== undefined && !incarnation)) return null;
    return { kind: 'calendar_event', slug, record_id, ...(incarnation ? { incarnation } : {}) };
  }
  if (row.kind === 'contact' || row.kind === 'project' || row.kind === 'booking' || row.kind === 'commitment') {
    const id = text(row.id);
    return id ? { kind: row.kind, id } : null;
  }
  return null;
};

/** The identity a record's Chat is kept under: the same record always gives the same text. */
export const recordChatIdentity = (ref: RecordChatRef): string => JSON.stringify(ref.kind === 'calendar_event'
  ? [ref.kind, ref.slug, ref.record_id, ref.incarnation ?? null] : [ref.kind, ref.id]);
