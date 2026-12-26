import type { CollectionRecord } from '../collections.js';

export interface MailInboxCursor {
  sort_at: number;
  record_id: string;
}

export interface MailInboxListRequest {
  slug: string;
  view: 'inbox' | 'snoozed';
  status: 'all' | 'unread' | 'starred';
  direction: 'all' | 'received' | 'sent';
  attachments: boolean;
  before?: MailInboxCursor;
  limit: number;
}

export interface MailInboxEntry extends CollectionRecord {
  /** Inbox order can differ from the original message date. */
  sort_at: number;
  snoozed_until?: number;
  returned_at?: number;
  /** Exact revision that "Return now" may release from the Snoozed view. */
  snooze_scope?: Pick<MailSnoozeChangeRequest, 'expected_incarnation' | 'expected_thread_id' | 'expected_revision'>;
}

export interface MailInboxListResult {
  records: MailInboxEntry[];
  now: number;
  next_wake_at?: number;
  /** Provider-verified folder for the Outlook Inbox page. */
  inbox_folder?: string;
}

export interface MailAllInboxesCursor {
  received_at: number;
  slug: string;
  record_id: string;
  scope: string;
}

export interface MailAllInboxesRequest {
  unread: boolean;
  before?: MailAllInboxesCursor;
}

export interface MailAllInboxesRow {
  slug: string;
  record_id: string;
  received_at: number;
  from: string;
  /** The sender's name, when the email carries one; absent for an email stored before Recued kept it. */
  sender_name?: string;
  subject: string;
  is_read: boolean | null;
}

export interface MailAllInboxesSource {
  slug: string;
  account: string;
  status: 'current' | 'behind' | 'limited' | 'unavailable';
}

export interface MailAllInboxesResult {
  rows: MailAllInboxesRow[];
  sources: MailAllInboxesSource[];
  next?: MailAllInboxesCursor;
  now?: number;
  next_wake_at?: number;
}

export interface MailSnoozeState {
  revision: string | null;
  until: number | null;
}

export type MailSnoozeChangeRequest = {
  slug: string;
  record_id: string;
  expected_incarnation: string;
  expected_thread_id: string;
  expected_revision: string | null;
} & ({ action: 'snooze'; until: number } | { action: 'return' });
