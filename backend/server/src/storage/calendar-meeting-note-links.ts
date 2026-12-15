import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, type CalendarMeetingNoteChangeRequest } from '@recued/contracts';

export const ensureCalendarMeetingNoteSchema = (db: Database.Database, noteTable: string): void => {
  db.exec(`CREATE TABLE IF NOT EXISTS calendar_meeting_notes (
    series_key TEXT PRIMARY KEY,
    id TEXT NOT NULL,
    note_id TEXT NOT NULL REFERENCES ${noteTable}(id) ON DELETE CASCADE,
    note_created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_calendar_meeting_notes_note ON calendar_meeting_notes(note_id)`);
};

export const createCalendarMeetingNoteLinks = (db: Database.Database) => {
  type Link = { id: string; note_id: string; note_created_at: number };
  const find = db.prepare('SELECT id, note_id, note_created_at FROM calendar_meeting_notes WHERE series_key = ?');
  const save = db.prepare(`INSERT INTO calendar_meeting_notes (series_key, id, note_id, note_created_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(series_key) DO UPDATE SET
      id = excluded.id, note_id = excluded.note_id, note_created_at = excluded.note_created_at`);
  const remove = db.prepare('DELETE FROM calendar_meeting_notes WHERE series_key = ?');
  const read = (seriesKey: string) => (find.get(seriesKey) as Link | undefined) ?? null;
  const change = db.transaction((expected: string | null, next: CalendarMeetingNoteChangeRequest['note'], verify: () => string) => {
    const seriesKey = verify();
    const previous = read(seriesKey);
    if (next === null && previous === null || next && previous?.note_id === next.id && previous.note_created_at === next.created_at) {
      return previous;
    }
    if ((previous?.id ?? null) !== expected) {
      throw new RpcError('conflict', 'The meeting note link changed. Check the current link and try again.', 409);
    }
    if (!next) { remove.run(seriesKey); return null; }
    const link = { id: randomUUID(), note_id: next.id, note_created_at: next.created_at };
    save.run(seriesKey, link.id, link.note_id, link.note_created_at);
    return link;
  }).immediate;
  return { read, change };
};
