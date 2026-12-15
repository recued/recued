export interface ChatSavedDraftContent {
  text: string;
  /** The existing Chat record-context envelope, separate from the typed text. */
  record_context?: string;
  reply_to_message_id?: string;
  read_only?: boolean;
  revision_of_plan_id?: string;
}

export interface ChatSavedDraft extends ChatSavedDraftContent {
  session_id: string;
  revision: string;
  updated_at: number;
}

export interface ChatSavedDraftTarget {
  session_id: string;
}

export interface ChatSavedDraftSave extends ChatSavedDraftTarget {
  expected_revision: string | null;
  content: ChatSavedDraftContent;
}

export interface ChatSavedDraftDiscard extends ChatSavedDraftTarget {
  expected_revision: string;
}

export interface ChatSavedDraftSnapshot {
  draft: ChatSavedDraft | null;
}

export interface ChatSavedDraftChange extends ChatSavedDraftSnapshot {
  status: 'applied' | 'conflict';
}
