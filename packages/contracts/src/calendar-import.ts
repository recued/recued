/** Keep the two review requests below the primary RPC envelope limit. */
export const CALENDAR_IMPORT_MAX_BYTES = 512 * 1024;
/** Events read from one file. A timetable often has one for each lesson of a school year. */
export const CALENDAR_IMPORT_MAX_EVENTS = 1_000;
/** Dates one import may add or replace, with every date of a repeating event counted. */
export const CALENDAR_IMPORT_MAX_DATES = 5_000;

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

/** How an event repeats. Its row's `timing` is its first date. */
export interface CalendarImportRepeat {
  /** In words: "Every Mon, Wed", "Every month on the 15th". Omitted for an unusual rule. Saved dates have only their
   *  weekdays ("Mon, Wed"), or nothing when they are on changing ones: the calendar keeps the dates and not the rule. */
  on?: string;
  /** A date at the time most of them have. The first or the last can be a moved one. */
  usual: CalendarImportTiming;
  last: CalendarImportTiming;
  /** Dates, with the ones the file leaves out not counted. */
  count: number;
  /** The file goes on after `last`: it has no end, or goes on longer than a series keeps. */
  continues?: true;
}

export interface CalendarImportRow {
  index: number;
  summary: string;
  location?: string;
  timing?: CalendarImportTiming;
  repeat?: CalendarImportRepeat;
  source_zone?: string;
  status: 'ready' | 'duplicate' | 'changed' | 'unavailable';
  reason?: string;
  existing?: { summary: string; timing: CalendarImportTiming; repeat?: CalendarImportRepeat };
  update?: {
    /** For a repeating event, what changes on any of `dates`. */
    details: CalendarImportDetailChange[];
    /** For a repeating event, the first dates it changes. The ones it does not change stay as they are. */
    dates?: CalendarImportDateChange[];
    /** Dates it changes beyond `dates`. */
    more_dates?: number;
  };
}

/** `before` alone is a date removed and `after` alone one added. The same time in both is a date whose details change. */
export interface CalendarImportDateChange { before?: CalendarImportTiming; after?: CalendarImportTiming }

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
