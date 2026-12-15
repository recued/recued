import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  calendarDayMs, dueSpan, isNoteProcedureApprovalId, isProcedureNoteId, NOTE_PROCEDURE_TEXT_MAX,
  RECUED_BUILTIN_SOURCE_ID, RpcError,
  type Note, type NoteProcedureApproveRequest, type NoteProcedureReadRequest, type NoteProcedureRef,
  type NoteProcedureReview, type NoteProcedureSnapshot, type NoteProcedureSummary, type NoteProceduresListRequest,
} from '@recued/contracts';
import { noteEditRevision } from '../note-edit-revision.js';
import { noteHasLocalHistory } from './note-version-store.js';

const TABLE = 'data_note_procedure';
const LOCAL_NOTE = RECUED_BUILTIN_SOURCE_ID('note');
type Row = { note_id: string; approval_id: string; title: string; body: string;
  approved_at: number; review_on: string; expires_at: number; active: number };
type SummaryRow = Omit<Row, 'body'>;

export const ensureNoteProcedureSchema = (db: Database.Database, noteTable: string): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      approval_id TEXT PRIMARY KEY NOT NULL,
      note_id TEXT NOT NULL REFERENCES ${noteTable}(id) ON DELETE CASCADE,
      note_created_at INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      approved_at INTEGER NOT NULL,
      approved_by TEXT NOT NULL,
      review_on TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      active INTEGER NOT NULL CHECK (active IN (0, 1))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_current_note_procedure ON ${TABLE}(note_id) WHERE active=1;
    CREATE INDEX IF NOT EXISTS idx_note_procedure_reviews ON ${TABLE}(review_on, approval_id) WHERE active=1;
  `);
};

const summary = (row: SummaryRow, now: number): NoteProcedureSummary => {
  const { note_id, approval_id, title, approved_at, review_on, expires_at, active } = row;
  return { note_id, approval_id, title, approved_at, review_on, expires_at,
    state: active === 0 ? 'superseded' : now >= expires_at ? 'review_due' : 'current' };
};

export function createNoteProcedureStore(db: Database.Database, readNote: (id: string) => Note | null) {
  const live = db.prepare<[string, number], Row>(`
    SELECT * FROM ${TABLE} WHERE note_id=? AND note_created_at=? AND active=1`);
  const exact = db.prepare<[string, number, string], Row>(`
    SELECT * FROM ${TABLE} WHERE note_id=? AND note_created_at=? AND approval_id=?`);
  const disable = db.prepare(`UPDATE ${TABLE} SET active=0 WHERE note_id=? AND active=1`);
  const insert = db.prepare(`
    INSERT INTO ${TABLE} (approval_id,note_id,note_created_at,title,body,approved_at,approved_by,review_on,expires_at,active)
    VALUES (@approval_id,@note_id,@note_created_at,@title,@body,@approved_at,@approved_by,@review_on,@expires_at,1)`);
  const list = db.prepare<{
    before: string | null; term: string; limit: number; offset: number; source: string;
  }, SummaryRow>(`
    SELECT p.note_id,p.approval_id,p.title,p.approved_at,p.review_on,p.expires_at,p.active
    FROM ${TABLE} p JOIN data_note n ON n.id=p.note_id AND n.created_at=p.note_created_at
    WHERE p.active=1 AND n.source_id=@source AND n.connection_id IS NULL
      AND n.deleted_at IS NULL AND n.sync_state='live'
      AND (@before IS NULL OR p.review_on<@before) AND instr(js_lower(p.title),@term)>0
    ORDER BY p.review_on,p.approval_id LIMIT @limit OFFSET @offset`);
  const local = (id: string) => {
    if (!isProcedureNoteId(id)) throw new RpcError('bad_request', 'Choose a note to review.', 400);
    const note = readNote(id);
    if (!note || !noteHasLocalHistory(note)) throw new RpcError('not_found', 'This local note is unavailable.', 404);
    return note;
  };
  const titleOf = (note: Note) => note.title?.trim() || 'Untitled note';
  const approve = db.transaction((input: NoteProcedureApproveRequest, approved_by: string, now: number) => {
    const note = local(input.note_id);
    const current = live.get(note.id, note.created_at);
    if (noteEditRevision(note) !== input.expected_revision || (current?.approval_id ?? null) !== input.expected_approval_id) {
      throw new RpcError('resource_changed', 'The note or its approval changed. Review it again before approving.', 409);
    }
    const day = typeof input.review_on === 'string' ? calendarDayMs(input.review_on) : null;
    try {
      if (typeof input.time_zone !== 'string' || input.time_zone.length > 128) throw new Error('Invalid zone');
      new Intl.DateTimeFormat('en', { timeZone: input.time_zone });
    } catch { throw new RpcError('bad_request', 'Choose a review date with a valid time zone.', 400); }
    const expires = day === null ? null : dueSpan(day, input.time_zone).end;
    if (expires === null || expires <= now) throw new RpcError('bad_request', 'Choose today or a later review date.', 400);
    if (!note.body.trim() || note.body.length > NOTE_PROCEDURE_TEXT_MAX) {
      throw new RpcError('bad_request', 'A procedure needs between 1 and 20,000 characters of note text.', 400);
    }
    const row = { note_id: note.id, note_created_at: note.created_at, approval_id: randomUUID(), active: 1,
      title: titleOf(note), body: note.body, approved_by, approved_at: now, review_on: input.review_on, expires_at: expires };
    disable.run(note.id);
    insert.run(row);
    return summary(row, now);
  });
  const review = db.transaction((input: NoteProcedureReadRequest, now: number): NoteProcedureReview => {
    if (input.approval_id !== undefined && !isNoteProcedureApprovalId(input.approval_id)) {
      throw new RpcError('bad_request', 'Choose an approved procedure.', 400);
    }
    const note = local(input.note_id);
    const current = live.get(note.id, note.created_at);
    const chosen = input.approval_id === undefined ? current : exact.get(note.id, note.created_at, input.approval_id);
    if (input.approval_id !== undefined && !chosen) throw new RpcError('not_found', 'This approved revision is unavailable.', 404);
    return { draft: { title: titleOf(note), body: note.body, revision: noteEditRevision(note) },
      current_approval_id: current?.approval_id ?? null, approval: chosen ? { ...summary(chosen, now), body: chosen.body } : null };
  });
  return {
    approve: (input: NoteProcedureApproveRequest, actor: string, now = Date.now()) => approve.immediate(input, actor, now),
    review: (input: NoteProcedureReadRequest, now = Date.now()) => review(input, now),
    list(input: NoteProceduresListRequest, now = Date.now()) {
      const { query = '', review_before, limit = 20, offset = 0 } = input;
      if (typeof query !== 'string' || query.length > 200 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
        || !Number.isSafeInteger(offset) || offset < 0
        || (review_before !== undefined && (typeof review_before !== 'string' || calendarDayMs(review_before) === null))) {
        throw new RpcError('bad_request', 'Choose a valid procedure search or review window.', 400);
      }
      const rows = list.all({ term: query.trim().toLowerCase(), before: review_before ?? null, limit: limit + 1, offset, source: LOCAL_NOTE });
      return { items: rows.slice(0, limit).map(row => summary(row, now)), more: rows.length > limit };
    },
    use(ref: NoteProcedureRef, now = Date.now()): NoteProcedureSnapshot {
      const note = local(ref.note_id);
      if (!isNoteProcedureApprovalId(ref.approval_id)) throw new RpcError('bad_request', 'Choose an approved procedure.', 400);
      const row = live.get(note.id, note.created_at);
      if (!row || row.approval_id !== ref.approval_id) {
        throw new RpcError('note_procedure_changed', 'The approved procedure has changed. Choose its current revision.', 409);
      }
      if (now >= row.expires_at) throw new RpcError('note_procedure_review_due', 'Review this procedure before using it in Chat.', 409);
      return { ...summary(row, now), body: row.body };
    },
  };
}
export type NoteProcedureStore = ReturnType<typeof createNoteProcedureStore>;
