import type { ReminderMailReference } from './reminder.js';

export interface TaskMailUpdateRequest {
  task_id: string;
  task_created_at: number;
  request_id: string;
  note: string;
  email: ReminderMailReference;
}

export interface TaskUpdateEntry {
  id: string;
  recorded_at: number;
  note: string;
  /** Only returned while this exact message is still retained in the same mailbox. */
  email: { ref: ReminderMailReference; subject: string } | null;
}

export interface TaskUpdateHistory {
  entries: TaskUpdateEntry[];
  next_before?: number;
}

export interface TaskMailUpdateResult {
  task_id: string;
  task_created_at: number;
  entry: TaskUpdateEntry;
}
