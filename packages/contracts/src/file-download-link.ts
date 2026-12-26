export const RECEPTION_FILE_DOWNLOAD_PATH = '/reception/download';
export const RECEPTION_FILE_DOWNLOAD_SET_PATH = `${RECEPTION_FILE_DOWNLOAD_PATH}/set`;

export const FILE_DOWNLOAD_LINK_LIFETIMES = {
  hour: 60 * 60_000,
  day: 24 * 60 * 60_000,
  week: 7 * 24 * 60 * 60_000,
  month: 30 * 24 * 60 * 60_000,
} as const;

export type FileDownloadLinkLifetime = keyof typeof FILE_DOWNLOAD_LINK_LIFETIMES;

export const FILE_DOWNLOAD_SET_MAX_FILES = 100;

export interface FileDownloadVersionSelection {
  record_id: string;
  version_id: string;
  selection_revision: string;
}

export interface FileDownloadLinkCreateRequest extends FileDownloadVersionSelection {
  request_id: string;
  lifetime: FileDownloadLinkLifetime;
}

export interface FileDownloadRecipientLinkCreateRequest extends FileDownloadLinkCreateRequest {
  recipient_email: string;
  sender: string;
}

export interface FileDownloadSetCreateRequest {
  request_id: string;
  files: FileDownloadVersionSelection[];
  lifetime: FileDownloadLinkLifetime;
}

export interface FileDownloadActivity {
  completed_count: number;
  last_completed_at: number | null;
}

export interface FileDownloadVersionActivity extends FileDownloadActivity {
  filename: string;
  version_saved_at: number;
}

export interface FileDownloadLinkSummary {
  link_id: string;
  filename: string;
  version_saved_at: number;
  created_at: number;
  expires_at: number;
  download_activity?: FileDownloadActivity;
  /** The inbox required to verify access, for the paired owner's view. */
  recipient_email?: string | null;
  recipient_verified_at?: number | null;
}

/** An unexpired, unrevoked grant in the file library. The filename in the
 * summary is the name used when the shared version is downloaded. */
export interface ActiveFileDownloadLink extends FileDownloadLinkSummary {
  record_id: string;
  current_filename: string | null;
  version_status: 'current' | 'older' | 'unavailable';
  /** Identifies the exact earlier version to compare, including after a rename. */
  version_key?: string;
}

export interface FileDownloadLinkCursor {
  expires_at: number;
  link_id: string;
}

export interface FileDownloadLinkListActiveRequest {
  cursor?: FileDownloadLinkCursor;
  limit?: number;
  /** Include shared sets in the same expiry-ordered pages as single file links. */
  include_sets?: true;
  /** Paired webclient only. A frozen note is never an editable file set. */
  include_notes?: true;
}

export interface FileDownloadLinkListActiveResult {
  links: ActiveFileDownloadLink[];
  sets?: FileDownloadSetSummary[];
  notes?: import('./note-share.js').ActiveNoteShare[];
  next_cursor?: FileDownloadLinkCursor;
}

export interface FileDownloadSetFile extends Pick<ActiveFileDownloadLink, 'record_id' | 'filename' | 'version_saved_at' | 'version_status'> {
  /** Present when the server supports editing this member. */
  member?: { file_index: number; revision: string; version_key: string };
  download_activity?: FileDownloadActivity;
  earlier_download_activity?: FileDownloadVersionActivity[];
}

export interface FileDownloadSetReplaceVersionRequest extends FileDownloadVersionSelection {
  link_id: string;
  file_index: number;
  expected_revision: string;
  request_id: string;
}

export interface FileDownloadSetSummary {
  link_id: string;
  files: FileDownloadSetFile[];
  created_at: number;
  expires_at: number;
}

export interface FileDownloadLinkCreated {
  link: FileDownloadLinkSummary;
  share_url: string;
}

export interface FileDownloadSetCreated {
  link: FileDownloadSetSummary;
  share_url: string;
}

export interface FileDownloadLinkRevokeRequest {
  record_id: string;
  link_id: string;
}
