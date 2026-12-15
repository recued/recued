import type { WorkEntity } from './work-entities.js';

export interface NoteVersionListRequest {
  id: string;
}

export interface NoteVersionRequest extends NoteVersionListRequest {
  version: number;
}

export interface NoteVersionSummary {
  version: number;
  title: string | null;
  saved_at: number;
}

export interface NoteVersionList {
  versions: NoteVersionSummary[];
}

export interface NoteVersionAttachmentChange {
  filename: string;
  version_saved_at?: number;
  state: 'add' | 'remove' | 'unavailable';
}

export interface NoteVersionPreview {
  current: { title: string | null; body: string; saved_at: number };
  saved: NoteVersionSummary & { body: string };
  /** Omitted for versions saved without attachment history. */
  attachment_changes?: NoteVersionAttachmentChange[];
  expected_revision: string;
}

export interface NoteVersionRestoreRequest extends NoteVersionRequest {
  expected_revision: string;
  restore_attachments?: true;
}

export interface NoteVersionRestoreResult {
  entity: Extract<WorkEntity, { _kind: 'note' }>;
  restored: boolean;
}
