import type { FileDownloadLinkLifetime } from './file-download-link.js';
import type { NoteFilesAddress } from './project-files.js';

export interface NoteShareLink {
  link_id: string;
  title: string;
  created_at: number;
  expires_at: number;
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
