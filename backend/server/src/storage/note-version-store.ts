import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RECUED_BUILTIN_SOURCE_ID, RpcError, type Note, type NoteVersionPreview, type NoteVersionSummary } from '@recued/contracts';
import { noteEditRevision } from '../note-edit-revision.js';

const KEEP = 10;
const LOCAL_NOTE = RECUED_BUILTIN_SOURCE_ID('note');

export interface NoteVersionFileReference {
  file_id: string;
  filename: string;
  version_saved_at?: number;
  library?: { source_id: string; key: string; content_hash: string };
}

export interface NoteVersionFiles {
  snapshot(noteId: string): NoteVersionFileReference[];
  plan(note: Note, saved: readonly NoteVersionFileReference[]): {
    changes: NonNullable<NoteVersionPreview['attachment_changes']>;
    revision: unknown;
    apply(): void;
  };
}

export const noteHasLocalHistory = (note: Note): boolean =>
  note.source_id === LOCAL_NOTE && note.sync_state === 'live' && note.deleted_at == null
  && note.connection_id === undefined && note.pending_write === undefined;

export function ensureNoteVersionSchema(db: Database.Database, noteTable: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS data_note_versions (
      version INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id TEXT NOT NULL REFERENCES ${noteTable}(id) ON DELETE CASCADE,
      title TEXT,
      body TEXT NOT NULL,
      saved_at INTEGER NOT NULL,
      attachments_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_data_note_versions_order
      ON data_note_versions (note_id, version DESC);
  `);
  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('data_note_versions') WHERE name='attachments_json'").get()) {
      db.exec('ALTER TABLE data_note_versions ADD COLUMN attachments_json TEXT');
    }
  }).immediate();
}

export function createNoteVersionStore(db: Database.Database) {
  const list = db.prepare<[string], NoteVersionSummary>(`
    SELECT version, title, saved_at FROM data_note_versions WHERE note_id = ? ORDER BY version DESC
  `);
  const read = db.prepare<[string, number], NoteVersionPreview['saved'] & { attachments_json: string | null }>(`
    SELECT version, title, body, saved_at, attachments_json FROM data_note_versions WHERE note_id = ? AND version = ?
  `);
  const latest = db.prepare<[string], { version: number }>(`
    SELECT version FROM data_note_versions WHERE note_id = ? ORDER BY version DESC LIMIT 1
  `);
  const insert = db.prepare('INSERT INTO data_note_versions (note_id, title, body, saved_at, attachments_json) VALUES (?, ?, ?, ?, ?)');
  const prune = db.prepare(`
    DELETE FROM data_note_versions WHERE note_id = ? AND version <= (
      SELECT version FROM data_note_versions WHERE note_id = ? ORDER BY version DESC LIMIT 1 OFFSET ${KEEP}
    )
  `);

  return {
    list: (id: string) => ({ versions: list.all(id) }),
    capture(note: Note, files?: NoteVersionFiles) {
      // The caller holds the same transaction as the content write.
      const attachments = files ? JSON.stringify(files.snapshot(note.id)) : null;
      insert.run(note.id, note.title ?? null, note.body, note.updated_at, attachments);
      prune.run(note.id, note.id);
    },
    plan(note: Note, version: number, files?: NoteVersionFiles) {
      const row = read.get(note.id, version);
      if (!row) throw new RpcError('not_found', 'This note version is no longer available.', 404);
      const { attachments_json, ...saved } = row;
      const attachments = files && attachments_json !== null
        ? files.plan(note, JSON.parse(attachments_json) as NoteVersionFileReference[]) : undefined;
      // The latest snapshot advances even if edits put the same text back in
      // the same millisecond. Bind the reviewed version to that exact state.
      const expected_revision = createHash('sha256')
        .update(JSON.stringify([noteEditRevision(note), latest.get(note.id)?.version, version, attachments?.revision])).digest('hex');
      const preview: NoteVersionPreview = {
        current: { title: note.title ?? null, body: note.body, saved_at: note.updated_at },
        saved, expected_revision, ...(attachments ? { attachment_changes: attachments.changes } : {}),
      };
      return { preview, attachments };
    },
  };
}
