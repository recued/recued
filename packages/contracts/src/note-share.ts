import type { ActiveFileDownloadLink, FileDownloadLinkLifetime } from './file-download-link.js';
import type { NoteFilesAddress } from './project-files.js';

export interface NoteShareLink {
  link_id: string;
  title: string;
  created_at: number;
  expires_at: number;
}

/** Owner list only. No note body, unshared filenames or access URL. */
export interface ActiveNoteShare extends NoteShareLink, NoteFilesAddress {
  text_status: 'same' | 'changed' | 'unavailable';
  file_count: number;
  files_to_review: number;
}

export interface NoteShareReviewRequest extends NoteFilesAddress {
  compare_link_id?: string;
}

export interface NoteShareComparison {
  link: NoteShareLink;
  body: string;
  files: {
    filename: string;
    version_saved_at: number;
    version_status: ActiveFileDownloadLink['version_status'];
    /** Compare only what was published. Other files may be deliberately private. */
    attachment: 'same' | 'replaced' | 'detached' | 'unverified';
    /** Exact version for the owner's file comparison, when still in history. */
    older_version?: { record_id: string; version_key: string };
    library_filename?: string;
    library_saved_at?: number;
  }[];
}

export interface NoteShareReview {
  title: string;
  body: string;
  revision: string;
  attachments: {
    link_id: string;
    filename: string;
    version_saved_at?: number;
    available: boolean;
  }[];
  active_links: NoteShareLink[];
  can_compare?: true;
  comparison?: NoteShareComparison;
}

export interface NoteShareCreateRequest extends NoteFilesAddress {
  request_id: string;
  expected_revision: string;
  attachment_ids: string[];
  lifetime: FileDownloadLinkLifetime;
}

export interface NoteShareCreated {
  link: NoteShareLink;
  share_url: string;
}

export interface NoteShareRevokeRequest extends NoteFilesAddress {
  link_id: string;
}
