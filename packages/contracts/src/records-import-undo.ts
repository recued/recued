import type { RecordsPackRef } from './records.js';

export interface RecordsImportUndoTarget {
  owner: RecordsPackRef;
  receipt_id: string;
}

export interface RecordsImportUndoResult {
  restored: number;
  removed: number;
  kept: number;
}

export interface RecordsImportUndoSummary {
  receipt_id: string;
  entity: string;
  started_at: number;
  retained_until: number;
  changed_rows: number;
  status: 'ready' | 'applied' | 'too_large' | 'namespace_changed';
  result?: RecordsImportUndoResult;
}

export interface RecordsImportUndoPreviewValue {
  text: string;
  truncated?: true;
}

export type RecordsImportUndoRow = { label?: string } & (
  | { id: string; action: 'remove' }
  | { id: string; action: 'restore'; fields: Array<{
      field: string;
      previous: RecordsImportUndoPreviewValue;
      current: RecordsImportUndoPreviewValue;
    }> }
  | { id: string; action: 'keep'; reason: 'edited' | 'missing' | 'referenced' | 'missing_reference' | 'already_matches' }
);

export interface RecordsImportUndoReview {
  summary: RecordsImportUndoSummary;
  revision?: string;
  counts: RecordsImportUndoResult;
  rows: RecordsImportUndoRow[];
  next_offset: number | null;
}
