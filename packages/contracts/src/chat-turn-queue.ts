/** D-265: durable execution state; delivery has its own progress. */
export type ChatQueuedTurnStatus =
  | 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'withdrawn';

export interface ChatQueuedTurn {
  turn_id: string;
  session_id: string;
  position: number;
  status: ChatQueuedTurnStatus;
  message: string;
  created_at: number;
  duplicate_count: number;
  read_only?: true;
  failure_reason?: 'attachment_deleted';
  /** A restorable composer message. Absent on older servers and structured/native turns. */
  withdraw_to_edit_available?: boolean;
  /** D-433 §6 — it carries what became of one line of a card of which another line still waits, so it ends without an
   *  answer: nothing to wait for, stop or cancel. Absent on older servers, and once the card's last line is answered. */
  quiet?: true;
}

/** Returned only after the original is durably withdrawn from execution.
 * Resending uses a fresh submission ID, current settings and the saved read-only choice. */
export interface ChatWithdrawnDraft {
  session_id: string;
  turn_id: string;
  message: string;
  attachments?: import('./chat.js').ChatMessageAttachment[];
  reply_to_message_id?: string;
  read_only?: true;
  revision_of_plan_id?: string;
}

export interface ChatTurnQueueSnapshot {
  generation: string;
  revision: number;
  turns: ChatQueuedTurn[];
}

export interface ChatTurnAcceptance {
  turn_id: string;
  status?: ChatQueuedTurnStatus;
  disposition?: 'accepted' | 'duplicate' | 'replayed';
}
