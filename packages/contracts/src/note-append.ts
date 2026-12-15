import type { NoteFilesAddress, WorkEntityFileCursor } from './project-files.js';

export interface NoteAppendReviewRequest {
  source: NoteFilesAddress;
  destination: NoteFilesAddress;
}

export interface NoteAppendAttachment extends WorkEntityFileCursor {
  filename: string;
  state: 'available' | 'already_attached' | 'unavailable';
}

export interface NoteAppendReview {
  review_id: string;
  destination_title: string;
  section: string;
  attachments: NoteAppendAttachment[];
}

export interface NoteAppendApplyRequest extends NoteAppendReviewRequest {
  review_id: string;
  request_id: string;
  attachment_link_ids: string[];
}

export interface NoteAppendResult {
  note_id: string;
  request_id: string;
}
