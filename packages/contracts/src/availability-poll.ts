import type { CalendarEventGuest } from './calendar-event-rpc.js';

export const AVAILABILITY_POLL_LIMITS = {
  min_times: 2,
  max_times: 5,
  max_guests: 20,
  max_title: 160,
  max_days_ahead: 60,
} as const;

export const RECEPTION_AVAILABILITY_POLL_PATH = '/reception/poll';

export interface AvailabilityPollTime {
  start_at: number;
  end_at: number;
}

export interface AvailabilityPollCreateInput {
  request_id: string;
  title: string;
  timezone: string;
  times: AvailabilityPollTime[];
  guests: CalendarEventGuest[];
  /** Link offered times to an existing event reviewed in Calendar. */
  reschedule?: AvailabilityPollRescheduleTarget & { expected_version: string };
}

export interface AvailabilityPollCalendar {
  slug: string;
  calendar_id: string;
  incarnation: string;
}

export interface AvailabilityPollRescheduleTarget {
  calendar: AvailabilityPollCalendar;
  source_id: string;
}

export interface AvailabilityPollRescheduleReview {
  expected_version: string;
  record_id: string;
  summary: string;
  current: AvailabilityPollTime & { timezone: string };
  guests: CalendarEventGuest[];
}

export interface AvailabilityPollRescheduleInput {
  poll_id: string;
  expected_version: string;
}

export interface AvailabilityPollChooseInput {
  poll_id: string;
  expected_revision: number;
  time_index: number;
  calendar: AvailabilityPollCalendar;
}

export interface AvailabilityPollEventDraft {
  creation_id: string;
  summary: string;
  timezone: string;
  time: AvailabilityPollTime;
  calendar: AvailabilityPollCalendar;
  guests: CalendarEventGuest[];
  reschedule?: AvailabilityPollRescheduleReview;
}

export interface AvailabilityPoll {
  poll_id: string;
  title: string;
  timezone: string;
  created_at: number;
  expires_at: number;
  revision: number;
  status: 'open' | 'expired' | 'closed' | 'chosen';
  reschedule?: AvailabilityPollRescheduleTarget;
  times: Array<AvailabilityPollTime & { available_count: number }>;
  guests: Array<CalendarEventGuest & {
    invite_id: string;
    link_version: number;
    /** null means no reply. An empty list is an explicit reply of "none work". */
    available_times: number[] | null;
  }>;
  chosen: {
    time_index: number;
    calendar: AvailabilityPollCalendar;
    event: { status: 'ready' | 'unconfirmed' } | { status: 'created' | 'rescheduled'; source_id: string };
  } | null;
}

export interface AvailabilityPollList {
  polls: AvailabilityPoll[];
  next_cursor: string | null;
}
