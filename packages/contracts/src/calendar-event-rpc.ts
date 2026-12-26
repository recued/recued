import type { CalendarEventRepeat } from './calendar-repeat.js';
import type { CollectionRecord } from './collections.js';
import { parseAddress, splitAddressList } from './contact.js';
import { mailRecipientInvalidReason } from './mail.js';
import type { Task } from './work-entities.js';
import type { PursuitDay } from './yours.js';

export interface CalendarEventGuest {
  email: string;
  display_name?: string;
}

export const CALENDAR_EVENT_GUEST_LIMITS = { count: 100, display_name: 256 } as const;

/** One concrete address per guest. Shared by the owner form and its server boundary. */
export const normalizeCalendarEventGuests = (value: unknown): CalendarEventGuest[] => {
  if (!Array.isArray(value) || value.length > CALENDAR_EVENT_GUEST_LIMITS.count) {
    throw new Error(`Choose up to ${CALENDAR_EVENT_GUEST_LIMITS.count} guests.`);
  }
  const guests = new Map<string, CalendarEventGuest>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.email !== 'string') {
      throw new Error('Enter one email address for each guest.');
    }
    if (mailRecipientInvalidReason(raw.email) !== null || splitAddressList(raw.email)[0] !== raw.email.trim()) {
      throw new Error('Enter one email address for each guest.');
    }
    const parsed = parseAddress(raw.email);
    if (!parsed || parsed.email !== raw.email.trim().toLowerCase()) {
      throw new Error('Enter one email address for each guest.');
    }
    if (raw.display_name !== undefined && (typeof raw.display_name !== 'string'
      || /[\x00-\x1f\x7f]/.test(raw.display_name)
      || new TextEncoder().encode(raw.display_name).length > CALENDAR_EVENT_GUEST_LIMITS.display_name)) {
      throw new Error('Use a shorter guest name without line breaks.');
    }
    if (!guests.has(parsed.email)) guests.set(parsed.email, { email: parsed.email,
      ...(raw.display_name?.trim() ? { display_name: raw.display_name.trim() } : {}) });
  }
  return [...guests.values()];
};

export interface CalendarNeedsReplyCursor {
  start_at: number;
  record_id: string;
}

export interface CalendarNeedsReplyRequest {
  time_zone: string;
  after?: CalendarNeedsReplyCursor;
}

export interface CalendarNeedsReplyItem extends CalendarNeedsReplyCursor {
  slug: string;
  calendar_name: string;
  title: string;
  end_at: number;
  is_all_day: boolean;
  organizer: CalendarEventGuest;
}

export interface CalendarNeedsReplyResult {
  /** Last synced candidates. Only opening the event can verify a response. */
  items: CalendarNeedsReplyItem[];
  sources: Array<{ slug: string; state: 'current' | 'stale' | 'unavailable' }>;
  next?: CalendarNeedsReplyCursor;
}

/** Paired owner UI: create, inspect and edit events, and respond to invitations. */
export interface CalendarEventRef {
  slug: string;
  source_id: string;
}

/** Owner-only preview of saved availability. Never reserves a time. */
export interface CalendarOverlapRequest {
  start_at: number;
  end_at: number;
  is_all_day: boolean;
  timezone: string;
  exclude?: CalendarEventRef & { expected_incarnation: string };
  include_bookings?: boolean;
}
export interface CalendarBookingOverlap {
  id: string;
  title: string;
  start_at: number;
  end_at: number;
}
export interface CalendarOverlapSource {
  slug: string;
  name: string;
  status: 'local' | 'synced' | 'stale' | 'unavailable';
  last_synced_at: number | null;
}

export interface CalendarOverlapResult {
  start_at: number;
  end_at: number;
  is_all_day: boolean;
  timezone: string;
  checked_at: number;
  events: Array<{
    summary: string;
    start_at: number;
    end_at: number;
    is_all_day: boolean;
    calendars: string[];
  }>;
  sources: CalendarOverlapSource[];
  /** Present when requested on a server that can answer booking checks. */
  bookings?: { status: 'checked'; overlaps: CalendarBookingOverlap[]; truncated: boolean }
    | { status: 'unavailable' };
  /** More saved rows or distinct events exist than this bounded preview read. */
  truncated: boolean;
}

/** Merged busy intervals, clipped to the checked window. No event payloads. */
export interface CalendarAvailabilityResult extends Pick<CalendarOverlapResult,
  'start_at' | 'end_at' | 'is_all_day' | 'timezone' | 'checked_at' | 'sources'> {
  busy: Array<{ start_at: number; end_at: number }>;
  /** The underlying calendar scan hit its row limit. */
  truncated: boolean;
  bookings?: { status: 'checked'; truncated: boolean } | { status: 'unavailable' };
}

export const CALENDAR_BOOKING_CONFLICT_DAYS = 14;

export interface CalendarBookingConflictsRequest {
  timezone: string;
}

export interface CalendarBookingConflictEvent {
  slug: string;
  record_id: string;
  summary: string;
  start_at: number;
  end_at: number;
  is_all_day: boolean;
}

export interface CalendarBookingConflictsResult {
  checked_at: number;
  timezone: string;
  bookings_checked: number;
  conflicts: Array<{ booking: CalendarBookingOverlap; events: CalendarBookingConflictEvent[] }>;
  sources: CalendarOverlapSource[];
  truncated: boolean;
}

export interface CalendarEventDetails {
  record_id: string;
  source_id: string;
  calendar_id: string;
  calendar_name?: string;
  summary: string;
  description: string;
  description_truncated?: true;
  location: string;
  /** The provider's saved conference link, when available. */
  conference_url?: string;
  start_at: number;
  end_at: number;
  updated_at: number;
  timezone: string;
  is_all_day: boolean;
  status: 'confirmed' | 'tentative' | 'cancelled';
  is_recurring: boolean;
  attendees?: ReadonlyArray<CalendarEventGuest & {
    response_status: 'accepted' | 'declined' | 'tentative' | 'needs_action';
  }>;
  /** The provider's complete count when the displayed list is bounded. */
  attendee_count?: number;
  /** 2026-12-24 — the alerts set on the event itself, in minutes before it starts, the earliest first (`calendarEventAlerts`).
   *  `[]` wants none. Absent: nothing is set on it, or a server from before that. */
  alerts?: readonly number[];
}

/** 2026-12-24 — what alerts the owner before an event besides its own `alerts`, and who sends those. */
export interface CalendarEventAlertSource {
  /** Recued's alert before every event with a time (Settings, What you are notified about), in minutes; `null` when it is off. */
  usual: number | null;
  /** `recued`: an event of Recued's own calendar, where its own alert comes from Recued, in place of the usual one. `calendar`: its
   *  connected calendar sends its own, and Recued the usual one as well. */
  sent_by: 'recued' | 'calendar';
}

/** D-407 slice 5 (§4.1, Q4, Q5) — the event's *Occasion* tick, from the calendar side. Present only on a server that
 *  offers it, and only for an event an occasion may hold: not cancelled, not past, not one occurrence of a repeating
 *  event. Absent, the app offers no tick (§10.5 I5). */
export interface CalendarEventOccasion {
  /** The occasion that holds this event; absent while none does. */
  owner?: {
    occasion_id: string;
    title: string;
    /** Private, or Shown by name (`occasionIsPrivate`). */
    private: boolean;
    /** The occasion wrote this event itself (*In my calendar*): it is changed in Yours, so no tick is offered. */
    written_by_occasion?: true;
  };
  /** Occasions waiting for their next date (they come back whenever the last one says), the one matching this event's
   *  organizer or place first, marked `match`. Ticking asks which one this is, or a new occasion. Empty when owned. */
  waiting: Array<{ occasion_id: string; title: string; private: boolean; match?: true }>;
  /** The event's own calendar marks it private (Q8). That marking stays the calendar's. */
  marked_private?: true;
}

export interface CalendarEventSnapshot {
  event: CalendarEventDetails;
  time_blocks?: {
    appointment: import('./calendar-time-block.js').CalendarTimeBlockAddress;
    blocks: import('./calendar-time-block.js').CalendarTimeBlock[];
  };
  time_block_appointment?: { appointment: import('./calendar-time-block.js').CalendarTimeBlockAddress; available: boolean };
  /** D-407 slice 5 — the *Occasion* tick (`CalendarEventOccasion`); absent from an older server. */
  occasion?: CalendarEventOccasion;
  /** 2026-12-24 — who alerts the owner before this event. Absent from an older server, which sends no alert of an event in
   *  Recued's own calendar: the app then offers none. */
  alert?: CalendarEventAlertSource;
  /** One-off timed event eligible for a lead-time reminder in Recued. */
  reminder_event?: import('./reminder.js').ReminderEventReference;
  /** The eligible event can also supply the deadline of a Recued task. */
  task_event_deadline_available?: true;
  /** Exact timed event whose end can be checked before a follow-up prompt. */
  follow_up_prompt_event?: import('./reminder.js').ReminderEventReference;
  /** Verified recurring occurrence eligible to carry local follow-ups. */
  calendar_follow_up?: import('./calendar-follow-up.js').CalendarFollowUpRef;
  /** Explicit saved Mail links from the full description, including a body
   * whose displayed preview is truncated. Discovery only, never authority. */
  mail_links?: string[];
  /** The same warehouse version, including its inline or blob-backed body. */
  record: CollectionRecord;
  resource_version: string;
  /** Prevents an old draft from editing a replacement calendar with the same slug. */
  incarnation: string | null;
  /** Unscoped event editing. Recurring instances use the explicit occurrence grant. */
  editable: boolean;
  /** A live read verified a Google Calendar instance with its own provider ID. */
  occurrence_edit?: 'allowed' | 'read_only';
  /** Present only when this server can delete this single local event. */
  deletable?: true;
  /** D-336 (spec §58) — present only when this server can delete this event from its connected
   *  calendar (Google, Outlook, CalDAV), read from that calendar in this request. `notice` says
   *  what the delete does: where the event goes from, and who is told. ⛔ Not `deletable`: an
   *  older client reads that as a local delete and tells the owner "Guests will not be
   *  notified", while Outlook and Google tell an event's guests it is cancelled. */
  provider_delete?: { notice: string };
  /** Fresh organizer authority for one Google occurrence. The series ID binds the review to that instance. */
  occurrence_cancel?: { series_id: string; notify_attendees: boolean };
  /** Owner controls for a future occurrence on a Recued calendar. */
  local_weekly_series?: {
    series_id: string;
    revision: string;
    remaining_count: number;
    /** Omitted too for a series that repeats by date ("the 15th"): its dates keep no weekday to move from. */
    reschedule?: {
      /** Upcoming, still-scheduled occurrences in series order. Week offsets include skipped dates. */
      occurrences: Array<{ source_id: string; week_offset: number }>;
      previous_start_at?: number;
    };
    /** 2026-12-24 — the event's alert can be changed, on this date or on it and every later one. Those are the dates of the whole
     *  event, its other weekdays too: how many they are, this one included, and the weekdays (none for one that repeats by date). */
    alert?: { count: number; days: PursuitDay[] };
  };
  /** Omitted by older servers and local editors, which support every patch field. */
  editable_fields?: Array<keyof CalendarEventPatch>;
  edit_notice?: string;
  read_only_reason?: string;
  /** A provider read succeeded for this request; absent on cached/local reads. */
  provider_verified?: true;
  /** Fresh authority to poll the guests of this one-off Google Calendar meeting. */
  availability_poll?: { guests: CalendarEventGuest[] };
  /** Saved details remain available when a remote refresh fails. */
  refresh_error?: string;
  /** Only a live provider invitation may offer organizer-facing responses. */
  invitation?: {
    organizer: { email: string; display_name?: string };
    attendee_email: string;
    response: 'accepted' | 'declined' | 'tentative' | 'needs_action';
    can_respond: boolean;
    scope: 'event' | 'occurrence' | 'series';
    unavailable_reason?: string;
    /** Present only where this server can decline this invitation without a
     *  reply: Outlook, and Google for an invitation from outside Google. It
     *  leaves the calendar and the organizer is not told
     *  (`CalendarEventRespondRequest.send_reply`). It does not depend on
     *  `can_respond`: a server may offer it on an invitation it cannot answer.
     *  An older server sends none, and no such action is offered. */
    can_decline_without_reply?: true;
    /** A fresh provider read verified a one-off invitation that accepts a time proposal. */
    can_propose_time?: true;
  };
}

export type CalendarInvitationResponse = 'accepted' | 'tentative' | 'declined';
export const CALENDAR_TIME_PROPOSAL_NOTE_MAX = 1000;
export interface CalendarEventTimeProposal {
  start_at: number;
  end_at: number;
  note?: string;
}

export type CalendarEventRespondRequest = CalendarEventRef & {
  expected_version: string;
  expected_incarnation: string;
} & ({
  response: CalendarInvitationResponse;
  /** `false`, with `declined` only, where the invitation offers
   *  `can_decline_without_reply`: decline without telling the organizer, and
   *  the invitation leaves the calendar. For an invite the owner does not want
   *  to answer, such as spam, where a reply would confirm the address. */
  send_reply?: false;
  proposal?: never;
} | {
  /** A distinct verb also makes older servers refuse the request before writing. */
  response: 'propose_time';
  proposal: CalendarEventTimeProposal;
  send_reply?: never;
});
export type CalendarEventRespondResult =
  | { removed: false; snapshot: CalendarEventSnapshot; proposal_submitted?: true }
  | { removed: true; source_id: string; response: 'declined' };

export interface CalendarEventPatch {
  summary?: string;
  description?: string;
  location?: string;
  start_at?: number;
  end_at?: number;
  /** D-407 slice 4 — marked private at its provider (Google `visibility`, Outlook `sensitivity`, CalDAV `CLASS`), or
   *  not: read back on the event as `marked_private` (Q8). */
  marked_private?: boolean;
  /** D-407 slice 4 — its one alert, in minutes before it, written as the provider's own; `null` for none. */
  alert_minutes?: CalendarEventAlertSetting;
}
/** 2026-12-24 — what an event's alert is set to: the minutes before it, `null` for none, or `'usual'` for nothing set on the event, so
 *  the owner's usual alert comes. The last is for Recued's own calendar only: a connected one has a default of its own. */
export type CalendarEventAlertSetting = number | null | 'usual';
/** The most minutes before an event its alert may come: four weeks, Google's limit. */
export const CALENDAR_EVENT_ALERT_MINUTES_MAX = 40_320;
/** An event alert's minutes: a whole number from 0 to four weeks. */
export const isCalendarEventAlertMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= CALENDAR_EVENT_ALERT_MINUTES_MAX;

export interface CalendarEventUpdateRequest extends CalendarEventRef {
  expected_version: string;
  expected_incarnation: string;
  /** Required when editing a verified occurrence of a recurring event. */
  scope?: 'occurrence';
  patch: CalendarEventPatch;
}

export interface CalendarEventOccurrenceTarget {
  calendar_id: string;
  series_id: string;
}

export interface CalendarEventDeletionCheckRequest extends CalendarEventRef {
  expected_incarnation: string;
  /** Required for occurrence cancellation and its provider status check. */
  occurrence?: CalendarEventOccurrenceTarget;
}

export interface CalendarEventDeleteRequest extends CalendarEventDeletionCheckRequest {
  expected_version: string;
}

export interface CalendarLocalSeriesDate {
  source_id: string;
  start_at: number;
  end_at: number;
}

export type CalendarLocalSeriesChangeRequest = CalendarEventDeleteRequest & { series_id: string } & (
  | { action: 'skip' }
  | { action: 'end'; expected_series_revision: string }
  | { action: 'reschedule'; expected_series_revision: string; dates: CalendarLocalSeriesDate[] }
  /** 2026-12-24 — the alert of this date, or with `following` of every later one too, on each of the event's weekdays. */
  | { action: 'alert'; alert_minutes: CalendarEventAlertSetting; following?: true }
);

export interface CalendarLocalSeriesChangeResult {
  snapshot: CalendarEventSnapshot;
  cancelled_record_ids: string[];
  rescheduled_record_ids?: string[];
  /** The dates whose alert is now the one asked for. */
  alerted_record_ids?: string[];
}

export interface CalendarEventDeleteResult extends CalendarEventRef {
  incarnation: string;
  deleted: true;
}

/** Absence is meaningful only on the same, still-existing calendar: the local calendar's own
 *  record, or a connected calendar that answers it has no such event (D-336 spec §58). */
export interface CalendarEventDeletionState extends CalendarEventRef {
  incarnation: string;
  snapshot: CalendarEventSnapshot | null;
}

export interface CalendarEventDestination {
  slug: string;
  calendar_id: string;
  name: string;
  provider: 'local' | 'gcal' | 'graph' | 'caldav' | 'ics_feed';
  incarnation: string;
  /** Present only when this live destination can send and track invitations. */
  can_invite?: true;
  invitation_unavailable_reason?: string;
  /** The verified destination can repeat an event every week. */
  can_repeat_weekly?: true;
  /** 2026-12-23 — and every month. A server from before that names none. */
  can_repeat_monthly?: true;
}

export interface CalendarEventDestinations {
  destinations: CalendarEventDestination[];
  unavailable: Array<{ slug: string; reason: string }>;
  task_blocks_available?: true;
  /** 2026-12-24 — Recued's alert before every event with a time, in minutes, `null` when it is off (`CalendarEventAlertSource`).
   *  Absent from an older server: the form then offers no alert. */
  usual_alert_minutes?: number | null;
}

/** Identity of the saved task that reserved the block. Task edits retain this key. */
export interface CalendarTaskIdentity {
  id: string;
  source_id: string;
  source_record_id: string | null;
  created_at: number;
}

export const calendarTaskIdentity = (task: Pick<Task, 'id' | 'source_id' | 'source_record_id' | 'created_at'>): CalendarTaskIdentity => ({
  id: task.id, source_id: task.source_id, source_record_id: task.source_record_id ?? null, created_at: task.created_at,
});

export const calendarTaskIdentityKey = (task: CalendarTaskIdentity): string =>
  JSON.stringify([task.id, task.source_id, task.source_record_id, task.created_at]);

export const readCalendarTaskIdentity = (value: unknown): CalendarTaskIdentity | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const { id, source_id, source_record_id, created_at } = row;
  const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 2048 && !/[\u0000-\u001f\u007f]/u.test(id);
  if (Object.keys(row).length !== 4 || !validId(id) || !validId(source_id) || (source_record_id !== null && !validId(source_record_id))
    || typeof created_at !== 'number' || !Number.isSafeInteger(created_at) || created_at < 0) return null;
  return { id, source_id, source_record_id, created_at };
};

export const canScheduleTask = (task: Pick<Task, 'done' | 'sync_state' | 'deleted_at' | 'pending_write'>): boolean =>
  !task.done && task.sync_state === 'live' && task.deleted_at == null && !task.pending_write;

export interface CalendarEventCreateRequest {
  slug: string;
  calendar_id: string;
  expected_incarnation: string;
  /** Retried unchanged until its outcome is known. A different draft needs a new ID. */
  creation_id: string;
  summary: string;
  description: string;
  location: string;
  start_at: number;
  end_at: number;
  timezone: string;
  is_all_day: boolean;
  /** Recued keeps this relationship for an explicitly scheduled, one-off timed block. */
  task?: CalendarTaskIdentity;
  repeat?: CalendarEventRepeat;
  guests?: CalendarEventGuest[];
  /** Explicit owner intent; required together with a nonempty guest list. */
  send_invitations?: true;
  /** D-407 slice 4 — marked private at its provider. */
  marked_private?: true;
  /** D-407 slice 4 — its one alert, minutes before it; `null` for none. Absent: the calendar's own default. */
  alert_minutes?: number | null;
}

export interface CalendarEventCreated {
  slug: string;
  snapshot: CalendarEventSnapshot;
  task_block?: true;
  /** Provider creation acknowledged the requested guests, not proof of email delivery. */
  invitations_requested?: true;
}

export interface CalendarEventSeriesCreated {
  slug: string;
  /** The series is confirmed. Connected calendars supply occurrences through sync. */
  series: {
    source_id: string;
    calendar_id: string;
    incarnation: string;
    creation_id: string;
    start_at: number;
    is_all_day: boolean;
    local?: true;
  };
  invitations_requested?: true;
}

export type CalendarEventCreateResult = CalendarEventCreated | CalendarEventSeriesCreated;

export const CALENDAR_EVENT_EDIT_LIMITS = {
  summary: 4096,
  location: 4096,
  description: 262_144,
} as const;
