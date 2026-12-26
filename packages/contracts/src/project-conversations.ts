import type { MailConversationScope, MailMessageRef } from './mail-compose/message.js';
import type { ProjectFilesAddress } from './project-files.js';

export interface ProjectConversationAddress extends ProjectFilesAddress {
  project_source_id: string;
}

export type ProjectConversationMailRef = MailMessageRef & { conversation: MailConversationScope };

export interface ProjectConversationCursor {
  linked_at: number;
  link_id: string;
}

export interface ProjectConversationLink extends ProjectConversationCursor {
  mailbox_slug: string;
  /** Projection of retained mail in the linked mailbox enrollment. */
  latest: {
    email: ProjectConversationMailRef;
    subject: string;
    from: string;
    /** The name the email gives, as the mail lists show it; its sender wrote it. */
    sender_name?: string;
    received_at: number;
    snippet: string;
    unread: boolean;
  } | null;
}

export interface ProjectConversationsListRequest extends ProjectConversationAddress {
  before?: ProjectConversationCursor;
}

export interface ProjectConversationsPage {
  conversations: ProjectConversationLink[];
  can_edit: boolean;
  next_cursor?: ProjectConversationCursor;
}

export interface ProjectConversationLinkRequest extends ProjectConversationAddress {
  email: ProjectConversationMailRef;
}

export interface ProjectConversationUnlinkRequest extends ProjectConversationAddress {
  link_id: string;
}
