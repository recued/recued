import type { FileAttachmentSelection } from './file-lifecycle.js';

export const TASK_COMPLETION_NOTE_MAX = 2_000;

export interface TaskCompletionEvidenceInput {
  request_id: string;
  task_created_at: number;
  expected_updated_at: number;
  note?: string;
  file?: Pick<FileAttachmentSelection, 'file_id' | 'selection_revision'>;
}

export interface TaskCompletionEntry {
  id: string;
  completed_at: number;
  note?: string;
  file?: {
    filename: string;
    /** Absent once this exact version is unavailable. */
    target?: { record_id: string; selection_revision: string };
  };
}

export interface TaskCompletionHistory {
  files_available: boolean;
  entries: TaskCompletionEntry[];
  next_before?: number;
}
