import type { DropLinkScanStatus } from './drop-link-config.js';
import type { FileAttachmentSelection } from './file-lifecycle.js';
import type { EndpointSummary } from './reception-registry.js';

export const DOCUMENT_INTAKE_OWNER = {
  publisher: 'recued-core',
  pack_slug: 'client-document-intake',
} as const;
export const DOCUMENT_INTAKE_ITEM = 'required_doc';
export const DOCUMENT_INTAKE_DROP_CONFIG = 'document_request';
export const DOCUMENT_CHECKLIST_DROP_CONFIG = 'document_checklist';
export const DOCUMENT_CHECKLIST_ITEM_MAX = 20;
export const DOCUMENT_EXPIRY_LOOKAHEAD_DAYS = 30;
/** Where the text of a reminder about missing documents takes its upload link (`core.mail.document-reminder.send`,
 *  2026-12-24). The server makes the link and puts it here as the email leaves, so a run, the question about it and the
 *  audit trail all hold these words and never the link. */
export const DOCUMENT_REMINDER_LINK_MARK = '[new upload link]';
/** What such a step's `upload_link` says for a link the server makes; an address in its place is the owner's own. */
export const DOCUMENT_REMINDER_NEW_LINK = 'new';

export const isDocumentUploadEndpoint = (endpoint: EndpointSummary | null): boolean => {
  const ref = endpoint?.packet_declaration.source_query_ref;
  return endpoint?.kind === 'drop_link' && ref?.kind === 'reception_drop_config'
    && ref.drop_config_id === DOCUMENT_INTAKE_DROP_CONFIG;
};

export const isDocumentChecklistEndpoint = (endpoint: EndpointSummary | null): boolean => {
  const ref = endpoint?.packet_declaration.source_query_ref;
  return endpoint?.kind === 'drop_link' && ref?.kind === 'reception_drop_config'
    && ref.drop_config_id === DOCUMENT_CHECKLIST_DROP_CONFIG;
};

export interface DocumentUploadTarget {
  id: string;
  incarnation: string;
}

export interface RequestedUpload {
  record_id: string;
  content_hash: string;
  filename: string;
  size_bytes: number;
  uploaded_at: number;
  scan_status: DropLinkScanStatus;
}

export interface SavedDocumentReview {
  request_incarnation: string;
  expected_version: number;
  expected_revision: number;
}

export interface ApprovedDocumentReview extends SavedDocumentReview {
  expected_valid_through: string | null;
}

export interface DocumentValidity {
  valid_through: string;
  status: 'valid' | 'expiring' | 'expired';
}

export type PendingDocumentUpload =
  | { state: 'waiting'; endpoint_id: string; expires_at: number; enabled: boolean }
  | { state: 'processing'; endpoint_id: string }
  | { state: 'unavailable'; endpoint_id: string }
  | {
      state: 'ready';
      endpoint_id: string;
      file: RequestedUpload;
      expected_version: number;
      expected_revision: number;
    };

export type DocumentUploadView = {
  label: string; client_name: string; saved_file_review?: SavedDocumentReview; supports_validity?: true;
} & (
  | { state: 'missing' | 'proposed' | 'closed' | 'shared' }
  | { state: 'received'; received_file?: FileAttachmentSelection; approved_review?: ApprovedDocumentReview;
      validity?: DocumentValidity; replacement?: PendingDocumentUpload }
  | PendingDocumentUpload
);

export type DocumentUploadChange = { target: DocumentUploadTarget } & (
  | { action: 'create' }
  | ({ action: 'request_replacement' } & ApprovedDocumentReview)
  | ({ action: 'set_valid_through'; valid_through: string | null } & ApprovedDocumentReview)
  | { action: 'revoke'; endpoint_id: string }
  | { action: 'decline'; endpoint_id: string }
  | ({ action: 'confirm_saved_file'; file_id: string; selection_revision: string; valid_through?: string } & SavedDocumentReview)
  | {
      action: 'confirm';
      endpoint_id: string;
      file_id: string;
      content_hash: string;
      expected_version: number;
      expected_revision: number;
      valid_through?: string;
    }
);

export interface DocumentUploadChangeResult {
  view: DocumentUploadView;
  share_url_once?: string;
}

export interface DocumentExpiryCursor {
  valid_through: string;
  incarnation: string;
}

export interface ExpiringDocumentsRequest {
  after?: DocumentExpiryCursor;
}

export interface ExpiringDocument {
  target: DocumentUploadTarget;
  label: string;
  client_name: string;
  validity: DocumentValidity;
  approved_review: ApprovedDocumentReview;
  replacement_pending: boolean;
}

export interface ExpiringDocumentsPage {
  documents: ExpiringDocument[];
  next?: DocumentExpiryCursor;
}

export interface DocumentChecklistSelection extends DocumentUploadTarget {
  label: string;
}

export interface DocumentChecklistRead {
  target: DocumentUploadTarget;
  cursor?: string;
}

export interface SharedDocumentChecklist {
  client_name: string;
  /** Who asks, as the client's page names them: what the owner typed for the last shared list, else the
   *  name of their Reception page. Absent while they gave neither. */
  sender_name?: string;
  open: boolean;
  candidates: DocumentChecklistSelection[];
  next_cursor?: string;
  /** The newest link of this request that has not ended. */
  active?: {
    endpoint_id: string;
    expires_at: number;
    enabled: boolean;
    /** A reminder made this link and took it to the client by email: the owner was never shown it. */
    from_reminder?: true;
    /** How many links before this one have not ended either (a reminder leaves the one before it to its own end).
     *  Revoking the link closes them all. Absent when there is none. */
    older_links?: number;
    items: Array<{ label: string; state: 'needed' | 'under_review' | 'received' | 'unavailable' }>;
  };
}

/** What `core.mail.document-reminder.send` answers. Never the link: the email alone carries it. */
export interface DocumentReminderResult {
  message_id: string;
  sent_at: number;
  /** A reminder of these same documents went to this client before and its link still works, so no email went out and no
   *  link was made. */
  already_sent: boolean;
  /** When the link in the client's email ends. Null for an email sent before with a link the owner gave. */
  link_ends_at: number | null;
}

/** What `core.mail.document-reminder.status` answers: whether a reminder of these documents is due, so a run that would
 *  send nothing does not ask the owner first. */
export interface DocumentReminderStatus {
  /** As in {@link DocumentReminderResult}. */
  already_sent: boolean;
  /** Which of them the client has handed in, by their records' ids. They wait for the owner's look, so an email that asks
   *  for the documents leaves these out; when it is all of them, there is nothing to ask for. */
  handed_in: string[];
  /** The email that already went, and when its link ends. Null where there is none. */
  message_id: string | null;
  sent_at: number | null;
  link_ends_at: number | null;
}

export type DocumentChecklistChange = { target: DocumentUploadTarget } & (
  /** An app that does not send `sender_name` gets the one `SharedDocumentChecklist` names. */
  | { action: 'create'; items: DocumentChecklistSelection[]; sender_name?: string }
  | { action: 'revoke'; endpoint_id: string }
);

export interface DocumentChecklistChangeResult {
  view: SharedDocumentChecklist;
  share_url_once?: string;
}

export interface MonthlyDocumentSettings {
  enabled: boolean;
  first_period: string;
  prepare_day: number;
  labels: string[];
}

export interface MonthlyDocumentTemplate {
  kind: 'template';
  target: DocumentUploadTarget;
  client_name: string;
  revision: string;
  default_period: string;
  labels: string[];
  next_cursor?: string;
  settings?: MonthlyDocumentSettings;
}

export interface MonthlyDocumentCycle {
  series_id: string;
  source: DocumentUploadTarget;
  period: string;
  client_name: string;
  client_email: string;
  prepare_on: string;
  state: 'before_start' | 'scheduled' | 'paused' | 'review' | 'waiting' | 'review_uploads' | 'ready' | 'unavailable' | 'closed';
  items: Array<{ label: string; state: 'needed' | 'under_review' | 'received' | 'unavailable'; target?: DocumentUploadTarget }>;
  revision?: string;
  request?: DocumentUploadTarget;
  link_expires_at?: number;
}

export type MonthlyDocumentRead =
  | { kind: 'template'; target: DocumentUploadTarget; cursor?: string }
  | { kind: 'board'; period?: string; after?: string }
  | { kind: 'cycle'; series_id: string; period: string };

export type MonthlyDocumentView =
  | MonthlyDocumentTemplate
  | { kind: 'board'; period: string; cycles: MonthlyDocumentCycle[]; next?: string }
  | { kind: 'cycle'; cycle: MonthlyDocumentCycle };

export type MonthlyDocumentChange =
  | { action: 'save'; target: DocumentUploadTarget; revision: string; settings: MonthlyDocumentSettings }
  | { action: 'publish'; series_id: string; period: string; revision: string };

export type MonthlyDocumentChangeResult =
  | { kind: 'saved'; period: string }
  | { kind: 'published'; cycle: MonthlyDocumentCycle; share_url_once?: string };
