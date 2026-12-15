import type { CalendarEventRef } from './calendar-event-rpc.js';

export const SESSION_SIGNUP_PAGE_MAX_DATES = 20;

export interface SessionSignupEventRef extends CalendarEventRef {
  record_id: string;
  incarnation: string;
}

export interface SessionSignupEvent extends SessionSignupEventRef {
  version: string;
  title: string;
  start_at: number;
  end_at: number;
  timezone: string;
}

export interface SessionSignupEvents {
  calendars: Array<{ slug: string; name: string }>;
  calendar: string | null;
  events: SessionSignupEvent[];
  next_offset: number | null;
}

export interface SessionSignupCreateInput {
  request_id: string;
  event: SessionSignupEventRef & { version: string };
  title: string;
  capacity: number;
}

/** Only these event details can pass to the public page. */
export interface SessionSignupDetails {
  title: string;
  start_at: number;
  end_at: number;
  timezone: string;
}

export interface SessionSignup extends SessionSignupDetails {
  signup_id: string;
  capacity: number;
  reserved: number;
  /** Seats open to a new reservation after protecting the active waitlist. */
  available_seats?: number;
  status: 'open' | 'full' | 'closed' | 'started' | 'event_changed';
}

export interface SessionSignupList {
  signups: SessionSignup[];
  next_cursor: string | null;
}

export interface SessionSignupPageSummary {
  page_id: string;
  title: string;
  revision: number;
  date_count: number;
  share_url: string | null;
}

export interface SessionSignupPage extends SessionSignupPageSummary {
  signups: SessionSignup[];
}

export interface SaveSessionSignupPage {
  action: 'save';
  request_id: string;
  title: string;
  signup_ids: string[];
  previous?: { page_id: string; revision: number };
}

export type SessionSignupPagesInput =
  | { action: 'list'; cursor?: string }
  | { action: 'get'; page_id: string }
  | SaveSessionSignupPage
  | { action: 'unpublish'; page_id: string; revision: number };

export type SessionSignupPagesResult =
  | { kind: 'list'; pages: SessionSignupPageSummary[]; next_cursor: string | null }
  | { kind: 'page'; page: SessionSignupPage }
  | { kind: 'unpublished' };

export interface SessionSignupAttendanceInput {
  signup_id: string;
  reservation_id: string;
  checked_in: boolean;
  expected_revision: number;
}

export interface SessionSignupMoveInput {
  signup_id: string;
  reservation_id: string;
  destination_signup_id: string;
}

export interface SessionSignupMoveResult {
  source: SessionSignupRoster;
  destination: SessionSignup;
}

export interface SessionSignupRoster extends SessionSignup {
  /** This server supports moving guests out of the upcoming session. */
  reservation_moves_available?: true;
  reservations: Array<{
    reservation_id: string;
    name: string;
    email: string;
    reserved_at: number;
    /** Present on servers that support owner check-in. */
    attendance?: { checked_in_at: number | null; revision: number };
  }>;
  share_url: string | null;
  waitlist?: {
    entries: Array<{
      waitlist_id: string;
      name: string;
      email: string;
      joined_at: number;
      offer?: { claim_url: string | null; expires_at: number };
    }>;
    next_offer_id?: string;
  };
}
