export const NOTE_MARKDOWN_IMPORT_LIMITS = {
  files: 100,
  file_bytes: 256 * 1024,
  total_bytes: 512 * 1024,
  path_length: 512,
} as const;

export interface NoteMarkdownImportRequest {
  folder: string;
  files: Array<{ path: string; body: string }>;
  /** Metadata for files selected from this folder and named by a Markdown link. */
  attachments?: NoteMarkdownImportAttachment[];
}

export interface NoteMarkdownImportAttachment {
  path: string;
  content_hash: string;
  size: number;
}

export interface NoteMarkdownImportUpload {
  key: string;
  content_hash: string;
}

export interface NoteMarkdownImportAttachmentPlan extends NoteMarkdownImportAttachment {
  upload: NoteMarkdownImportUpload;
  saved: boolean;
}

export interface NoteMarkdownImportPreviewRequest extends NoteMarkdownImportRequest {
  compare_path?: string;
}

export interface NoteMarkdownImportItem {
  path: string;
  title: string;
  state: 'new' | 'imported' | 'changed' | 'unavailable' | 'empty';
  note_id?: string;
  can_update?: true;
  relink?: { note_id: string; title: string; from_path: string };
  excerpt?: string;
  linked_count: number;
  unresolved_count: number;
  unresolved_links: string[];
  attachment_paths?: string[];
}

export interface NoteMarkdownImportUpdate {
  path: string;
  review_token: string;
}

export interface NoteMarkdownImportComparison extends NoteMarkdownImportUpdate {
  saved_markdown: string;
  incoming_markdown: string;
}

export interface NoteMarkdownImportPreview {
  revision: string;
  folder: string;
  notes: NoteMarkdownImportItem[];
  comparison?: NoteMarkdownImportComparison;
  /** Present on servers that support importing linked files. */
  attachment_paths?: string[];
  attachments?: NoteMarkdownImportAttachmentPlan[];
}

export interface NoteMarkdownImportApplyRequest extends NoteMarkdownImportRequest {
  revision: string;
  updates?: NoteMarkdownImportUpdate[];
}

export interface NoteMarkdownImportRelinkRequest extends NoteMarkdownImportRequest {
  revision: string;
  path: string;
  note_id: string;
}

export interface NoteMarkdownImportResult {
  folder: string;
  notes: NoteMarkdownImportItem[];
  created_count: number;
  updated_count?: number;
  attached_file_count?: number;
}
