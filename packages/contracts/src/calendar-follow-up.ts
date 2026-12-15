/** A saved occurrence and the series it belonged to when the owner opened it. */
export interface CalendarFollowUpRef {
  slug: string;
  source_id: string;
  record_id: string;
  incarnation: string;
  received_at: number;
  series_key: string;
}

export interface CalendarFollowUpMeeting {
  title: string;
  start_at: number;
  timezone: string;
  is_all_day: boolean;
}

export interface CalendarFollowUpTask {
  id: string;
  title: string;
  due_at?: number;
  meeting: CalendarFollowUpMeeting;
}

export interface CalendarFollowUpPage {
  items: CalendarFollowUpTask[];
  offset: number;
  more: boolean;
}
