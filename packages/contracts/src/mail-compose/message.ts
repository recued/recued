import type { MailForwardContext, MailReplyContext } from './types.js';
import type { FileAttachmentSelection } from '../file-lifecycle.js';

/** A single RFC Message-ID, in the canonical spelling used for reply drafts. */
export const normalizeMailReplyMessageId = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 998) return null;
  const bare = value.trim().replace(/^<([^<>]+)>$/, '$1');
  const id = `<${bare}>`;
  return /^[^\s<>@]+@[^\s<>@]+$/u.test(bare) && !/[\u0000-\u001f\u007f]/u.test(bare)
    && new TextEncoder().encode(id).length <= 998 ? id : null;
};

export interface MailConversationScope {
  thread_id: string | null;
  incarnation: string;
  /** Exact saved message when the mailbox has no thread identity. */
  single_message?: { source_id: string; received_at: number };
}
export interface MailMessageRef {
  slug: string;
  record_id: string;
  /** Constrains a conversation selection to its original mailbox and thread. */
  conversation?: MailConversationScope;
  /** Reopening an email from a reminder must retain its saved identity. */
  expected_reminder_ref?: import('../reminder.js').ReminderMailReference;
}
/** Resolve a saved reply's RFC header within its sending mailbox. */
export interface MailReplyOriginalRequest {
  slug: string;
  rfc_message_id: string;
}
export interface MailMessageAttachmentsRequest extends MailMessageRef {
  expected_incarnation?: string;
}
export interface MailMessageAttachment {
  file_id: string;
  filename: string;
  mime_type: string;
  size: number | null;
  content_hash?: string;
  selection_revision?: string;
  unavailable_reason?: string;
}
/** Retained links only; no remote attachment fetch or mailbox write. */
export interface MailMessageAttachmentsSnapshot extends MailMessageRef {
  incarnation: string;
  items: MailMessageAttachment[];
  warnings: string[];
  truncated: boolean;
  can_save_as_version?: true;
}
export interface MailAttachmentVersionSource extends MailMessageAttachmentsRequest {
  expected_incarnation: string;
  file_id: string;
  selection_revision: string;
  content_hash: string;
}
export type MailAttachmentVersionRequest =
  | { action: 'review'; source: MailAttachmentVersionSource; destination: { record_id: string; selection_revision: string } }
  | { action: 'save'; source: MailAttachmentVersionSource; destination: { record_id: string; revision: string } };
export type MailAttachmentVersionResult =
  | { action: 'review'; attachment: FileAttachmentSelection; destination: FileAttachmentSelection; revision: string }
  | { action: 'save'; record_id: string; version_key: string };
export interface MailConversationCursor { received_at: number; record_id: string }
export interface MailConversationRequest extends MailMessageRef {
  before?: MailConversationCursor;
  expected_incarnation?: string;
  expected_thread_id?: string | null;
}
export interface MailConversationItem {
  record_id: string;
  source_id: string;
  modified_at: number;
  size_bytes: number;
  to: string[];
  from: string;
  /** The sender's name, when the email carries one; absent for an email stored before Recued kept it. */
  sender_name?: string;
  subject: string;
  received_at: number;
  direction: 'inbound' | 'outbound' | 'unknown';
  folder: string;
  is_read: boolean;
  is_flagged?: boolean;
  has_attachments: boolean;
  snippet: string;
}
/** A page of retained metadata, never a claim of complete remote history. */
export interface MailConversationSnapshot {
  slug: string;
  anchor: MailConversationItem;
  thread_id: string | null;
  incarnation: string | null;
  mailbox_address: string;
  messages: MailConversationItem[];
  next_before?: MailConversationCursor;
  /** Present when this mailbox and conversation support Recued Inbox snooze. */
  snooze?: import('./inbox.js').MailSnoozeState;
}
export type MailConversationAttachmentSelection = Pick<MailAttachmentVersionSource,
  'record_id' | 'file_id' | 'selection_revision' | 'content_hash'>;
export interface MailConversationAttachment extends MailMessageAttachment {
  record_id: string;
  from: string;
  received_at: number;
  /** The immutable file ID a successful Attach will return. */
  version_id?: string;
}
export type MailConversationAttachmentsRequest =
  | { action: 'list'; anchor: MailMessageRef; before?: MailConversationCursor }
  | { action: 'retain'; anchor: MailMessageRef & { conversation: MailConversationScope }; selections: MailConversationAttachmentSelection[] };
export type MailConversationAttachmentsResult =
  | { action: 'list'; scope: MailConversationScope; items: MailConversationAttachment[]; incomplete: boolean; next_before?: MailConversationCursor }
  | { action: 'retain'; files: FileAttachmentSelection[] };
/** A bounded, plain-text owner read. No provider state is changed. */
export interface MailMessageSnapshot extends MailMessageRef {
  /** Available on a paired webclient when this saved email can be linked to a task update. */
  task_update_available?: true;
  reminder_ref?: import('../reminder.js').ReminderMailReference;
  /** The original Message-ID when it identifies just this message in this mailbox. */
  reply_draft_message_id?: string;
  from: string;
  /** The sender's name, when the email carries one. The sender writes it: in an open email it stands beside the address, never alone. */
  sender_name?: string;
  to: string[];
  cc: string[];
  subject: string;
  received_at: number;
  body: string | null;
  body_truncated: boolean;
  read: 'provider' | 'stored';
  reply: MailReplyContext | null;
  reply_unavailable_reason?: string;
  /** Absent on older servers; forwarding requires a fresh complete original. */
  forward?: MailForwardContext | null;
  forward_unavailable_reason?: string;
  /** Absent on older servers. Sending access is independent of these actions. */
  state?: MailMessageState;
}

export interface MailMessageState {
  /** Binds an action to this message in this enrollment of the mailbox. */
  identity: string | null;
  is_read: boolean;
  is_flagged: boolean;
  verified: boolean;
  can_mark: boolean;
  can_flag: boolean;
  /** Verified placement on Gmail, including the empty folder for unlabeled mail. */
  folder?: string;
  /** This mailbox can change Inbox placement and still sync the result. */
  can_change_inbox?: boolean;
  /** Gmail's verified label IDs. Includes system labels used by Inbox and flag actions. */
  labels?: readonly string[];
  can_change_labels?: true;
  /** This Outlook mailbox can list folders and move the verified message. */
  can_move_to_folder?: true;
  unavailable_reason?: string;
}
export interface MailUserLabel {
  id: string;
  name: string;
}
export interface MailLabelCatalog {
  slug: string;
  incarnation: string;
  labels: MailUserLabel[];
}
export interface MailMessageLabelsChange extends MailMessageRef {
  expected_identity: string;
  add_labels: string[];
  remove_labels: string[];
}

export interface MailMoveFolder {
  id: string;
  name: string;
  has_children: boolean;
}

export type MailMessageMoveRequest = MailMessageRef & { expected_identity: string } & (
  | { action: 'folders'; parent_id?: string }
  | { action: 'move'; source_folder_id: string; destination_folder_id: string; request_id: string }
);

export type MailMessageMoveResult =
  | { kind: 'folders'; current_folder: MailMoveFolder; folders: MailMoveFolder[] }
  | { kind: 'moved'; slug: string; previous_record_id: string; destination: MailMoveFolder;
      record: import('../collections.js').CollectionRecord };

export interface MailMessageStateChange extends MailMessageRef {
  expected_identity: string;
  change: { kind: 'read' | 'star' | 'inbox'; value: boolean };
}
export interface MailMessageStateResult extends MailMessageRef {
  state: MailMessageState;
  record: import('../collections.js').CollectionRecord;
}
