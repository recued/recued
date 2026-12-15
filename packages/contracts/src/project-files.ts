/** The stored project or note instance that owns the attachment links. */
export interface ProjectFilesAddress {
  project_id: string;
  project_created_at: number;
}

export interface NoteFilesAddress {
  note_id: string;
  note_created_at: number;
}

export interface WorkEntityFileCursor {
  attached_at: number;
  link_id: string;
}

export interface WorkEntityFileAttachment extends WorkEntityFileCursor {
  filename: string;
  /** Available only while the exact attached copy can be opened. */
  file?: { record_id: string; selection_revision: string };
}

export interface WorkEntityFilesListRequest {
  before?: WorkEntityFileCursor;
}

export interface WorkEntityFilesPage {
  attachments: WorkEntityFileAttachment[];
  can_edit: boolean;
  next_cursor?: WorkEntityFileCursor;
}

export interface WorkEntityFileAttachRequest {
  file_id: string;
  selection_revision: string;
}

export interface WorkEntityFileDetachRequest {
  link_id: string;
}

export type ProjectFilesListRequest = ProjectFilesAddress & WorkEntityFilesListRequest;
export type ProjectFileAttachRequest = ProjectFilesAddress & WorkEntityFileAttachRequest;
export type ProjectFileDetachRequest = ProjectFilesAddress & WorkEntityFileDetachRequest;
export type ProjectFilesPage = WorkEntityFilesPage;
export type ProjectFileCursor = WorkEntityFileCursor;
export type ProjectFileAttachment = WorkEntityFileAttachment;

export type NoteFilesListRequest = NoteFilesAddress & WorkEntityFilesListRequest;
export type NoteFileAttachRequest = NoteFilesAddress & WorkEntityFileAttachRequest;
export type NoteFileDetachRequest = NoteFilesAddress & WorkEntityFileDetachRequest;
