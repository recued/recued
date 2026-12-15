/** Keep the two review requests below the primary RPC envelope limit. */
export const CALENDAR_IMPORT_MAX_BYTES = 512 * 1024;

export interface CalendarImportReviewRequest {
  text: string;
  time_zone: string;
}

export interface CalendarImportApplyRequest extends CalendarImportReviewRequest {
  revision: string;
  /** Rows reviewed as additions. */
  selected: number[];
  /** Rows reviewed as updates to existing events. */
  selected_updates?: number[];
}

export interface CalendarImportTiming {
  start_at: number;
  end_at: number;
  timezone: string;
  is_all_day: boolean;
}

export interface CalendarImportRow {
  index: number;
  summary: string;
  location?: string;
  timing?: CalendarImportTiming;
  source_zone?: string;
  status: 'ready' | 'duplicate' | 'changed' | 'unavailable';
  reason?: string;
  existing?: { summary: string; timing: CalendarImportTiming };
  update?: { details: CalendarImportDetailChange[] };
}

export interface CalendarImportDetailChange {
  field: 'location' | 'description' | 'status' | 'availability' | 'marked_private';
  before: string;
  after: string;
}

export interface CalendarImportReview {
  revision: string;
  rows: CalendarImportRow[];
  omitted: number;
}

export interface CalendarImportResult {
  added: number;
  updated?: number;
  first: CalendarImportTiming;
}
