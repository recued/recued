/** D-410 part 5c, step 3a — where an automation set to Booking makes its bookings, and its turn's read of the owner's
 *  free times (spec §7.5, §6; §12 part 5c).
 *
 *  **Where its bookings go.** The owner names the app (Cal.com, Acuity or Calendly) and what is booked there: an event
 *  type, or an appointment type. The host copies it to each turn of a booking automation, as it copies the reach.
 *
 *  **Its free times.** A booking case's turn reads the owner's free times for one day (`case.free_times`). Recued writes
 *  the read from the setting, through the app's own read, and the turn sees only the free start times, in the owner's
 *  zone: no event, no person. That is no data by name, so the reach stays limited (§6). The gate lets that read alone
 *  through for the turn, the configured app's (`decideAiAutomationRead`). */
import type { ExecutionSource } from './commits.js';
import type { ToolEntry } from './chat.js';
import { aiAutomationOf, INCIDENT_RANKS, type IncidentRank } from './ai-automation-grid.js';
import {
  BOOKING_APP_NAMES, bookingFreeStarts, bookingInstant, calComPayload, recuedBookingOpDeclaration, type BookingFreeTimeReader,
} from './booking-op-terms.js';
import type { OpRoleSource, OpTermDeclaration } from './op-terms.js';
import { valueAtPath } from './op-term-checks.js';
import { fallbackDisplayName } from './contact.js';

/** The booking apps an automation books on, each with its pack's catalog and ops: the read of its free times, by the id
 *  the gate knows it by and the id the chat runs it by, and the ops a booking is made, moved and cancelled with. */
export interface AiAutomationBookingApp {
  readonly catalog_slug: string;
  readonly free_times: { readonly operation_id: string; readonly raw_op_id: string };
  readonly create: string;
  /** Calendly's pack has no move: a time is changed there by cancelling and booking again. */
  readonly move?: string;
  readonly cancel: string;
}

export const AI_AUTOMATION_BOOKING_APPS: Readonly<Record<BookingFreeTimeReader, AiAutomationBookingApp>> = {
  calcom: {
    catalog_slug: 'calcom',
    free_times: { operation_id: 'recued-core/calcom.slot.search', raw_op_id: 'recued-core.calcom.slot.search' },
    create: 'recued-core/calcom.booking.create', move: 'recued-core/calcom.booking.reschedule',
    cancel: 'recued-core/calcom.booking.cancel',
  },
  acuity: {
    catalog_slug: 'acuity',
    free_times: { operation_id: 'recued-core/acuity.availability.time.search', raw_op_id: 'recued-core.acuity.availability.time.search' },
    create: 'recued-core/acuity.appointment.create', move: 'recued-core/acuity.appointment.reschedule',
    cancel: 'recued-core/acuity.appointment.cancel',
  },
  calendly: {
    catalog_slug: 'calendly',
    free_times: { operation_id: 'recued-core/calendly.event_type.available_times', raw_op_id: 'recued-core.calendly.event_type.available_times' },
    create: 'recued-core/calendly.event.invitee.create', cancel: 'recued-core/calendly.event.cancel',
  },
};

export const AI_AUTOMATION_BOOKING_APP_IDS = Object.keys(AI_AUTOMATION_BOOKING_APPS) as readonly BookingFreeTimeReader[];
export const isAiAutomationBookingApp = (value: unknown): value is BookingFreeTimeReader =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(AI_AUTOMATION_BOOKING_APPS, value);

/** Where an automation set to Booking makes its bookings: the app, and what is booked there, as the app names it
 *  (Cal.com's event type id, Acuity's appointment type id, Calendly's event type URI). */
export interface AiAutomationBookingSetting {
  readonly app: BookingFreeTimeReader;
  readonly event_type: string;
  /** D-410 part 5c, step 4b — the owner's notice period, in hours: a booking moved or cancelled less than this before
   *  it surfaces (§7.5). Absent: *recommended*, 24. */
  readonly notice_hours?: AiAutomationBookingNoticeHours;
  /** Only offer and book Monday through Friday in the owner's time zone. */
  readonly weekdays_only?: true;
  /** Explicit local start days. ISO Monday=1 to Sunday=7. */
  readonly allowed_days?: readonly number[];
  /** Starts at noon through 4:59 pm in the owner's time zone. */
  readonly afternoons_only?: true;
  /** Ask on a new booking until this desk has a confirmed booking for this verified sender. */
  readonly ask_first_booking?: true;
  /** Prepare alternatives for review on a confirmed slot conflict. Never sends a reply. */
  readonly prepare_alternatives?: true;
}

/** D-410 part 5c, step 4b — the notice periods an owner chooses among, in hours; 24 to start with (*recommended*). */
export const AI_AUTOMATION_BOOKING_NOTICE_HOURS = [12, 24, 48, 72] as const;
export type AiAutomationBookingNoticeHours = typeof AI_AUTOMATION_BOOKING_NOTICE_HOURS[number];
export const AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT: AiAutomationBookingNoticeHours = 24;
export const isAiAutomationBookingNoticeHours = (value: unknown): value is AiAutomationBookingNoticeHours =>
  (AI_AUTOMATION_BOOKING_NOTICE_HOURS as readonly unknown[]).includes(value);

/** A setting's notice period, in milliseconds: the owner's, or 24 hours. */
export const aiAutomationBookingNoticeMs = (setting: Pick<AiAutomationBookingSetting, 'notice_hours'> | undefined): number =>
  (setting?.notice_hours ?? AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT) * 3_600_000;

/** What each app's "what is booked" looks like: a number for Cal.com and Acuity, Calendly's URI for its own. */
const EVENT_TYPE_FORMS: Readonly<Record<BookingFreeTimeReader, RegExp>> = {
  calcom: /^[1-9]\d{0,11}$/u,
  acuity: /^[1-9]\d{0,11}$/u,
  calendly: /^https:\/\/api\.calendly\.com\/event_types\/[A-Za-z0-9-]{1,64}$/u,
};

/** The owner's setting, checked (`dishes.update`): the app and what is booked there, nothing else. */
export const parseAiAutomationBookingSetting = (
  value: unknown,
): { readonly booking: AiAutomationBookingSetting } | { readonly error: string } => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { error: 'booking must be an object' };
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((key) => key !== 'app' && key !== 'event_type' && key !== 'notice_hours' && key !== 'afternoons_only' && key !== 'allowed_days' && key !== 'weekdays_only' && key !== 'ask_first_booking' && key !== 'prepare_alternatives');
  if (unknown.length > 0) return { error: `booking does not take ${unknown.join(', ')}` };
  if (!isAiAutomationBookingApp(raw.app)) return { error: `booking.app must be one of ${AI_AUTOMATION_BOOKING_APP_IDS.join(', ')}` };
  const event_type = typeof raw.event_type === 'number' ? String(raw.event_type) : raw.event_type;
  if (typeof event_type !== 'string' || !EVENT_TYPE_FORMS[raw.app].test(event_type)) {
    return { error: raw.app === 'calendly'
      ? 'booking.event_type must be the Calendly event type\'s URI'
      : `booking.event_type must be the ${BOOKING_APP_NAMES[raw.app]} ${raw.app === 'acuity' ? 'appointment' : 'event'} type's number` };
  }
  if (raw.notice_hours !== undefined && !isAiAutomationBookingNoticeHours(raw.notice_hours)) {
    return { error: `booking.notice_hours must be one of ${AI_AUTOMATION_BOOKING_NOTICE_HOURS.join(', ')}` };
  }
  if (raw.prepare_alternatives !== undefined && raw.prepare_alternatives !== true) return { error: 'booking.prepare_alternatives must be true or omitted' };
  if (raw.ask_first_booking !== undefined && raw.ask_first_booking !== true) return { error: 'booking.ask_first_booking must be true or omitted' };
  if (raw.afternoons_only !== undefined && raw.afternoons_only !== true) return { error: 'booking.afternoons_only must be true or omitted' };
  if (raw.weekdays_only !== undefined && raw.weekdays_only !== true) return { error: 'booking.weekdays_only must be true or omitted' };
  if (raw.allowed_days !== undefined && (!validBookingDays(raw.allowed_days)
    || (raw.weekdays_only && raw.allowed_days.some(n => n > 5)))) return { error: 'Choose one or more valid booking days.' };
  return { booking: { app: raw.app, event_type,
    ...(raw.allowed_days && { allowed_days: [...raw.allowed_days].sort((a,b) => a-b) }),
    ...(raw.prepare_alternatives ? { prepare_alternatives: true as const } : {}),
    ...(raw.afternoons_only ? { afternoons_only: true as const } : {}),
    ...(raw.ask_first_booking ? { ask_first_booking: true as const } : {}), ...(raw.weekdays_only ? { weekdays_only: true as const } : {}), ...(raw.notice_hours !== undefined ? { notice_hours: raw.notice_hours } : {}) } };
};

/** What a turn's source says of the automation's bookings, checked again as anything from a source is: a setting the
 *  host did not write as one reads as none, and the turn reads no free times. */
export const aiAutomationTurnBookingOf = (source: ExecutionSource | undefined): AiAutomationBookingSetting | undefined => {
  const booking: unknown = aiAutomationOf(source)?.booking;
  if (booking === undefined) return undefined;
  const parsed = parseAiAutomationBookingSetting(booking);
  return 'booking' in parsed ? parsed.booking : undefined;
};

// ────────────────────────────────────────────────────────────────
// The turn's free times (`case.free_times`)
// ────────────────────────────────────────────────────────────────

/** An AI automation's own tool, as `case.lookup` is: not a Tier-1 name, so no door, grant switch or MCP list has it. */
export const AI_AUTOMATION_FREE_TIMES_TOOL = 'case.free_times';

/** How far ahead a turn reads free times (*recommended*): two months. */
export const AI_AUTOMATION_FREE_TIMES_DAYS_AHEAD = 62;
/** At most this many free times a day are returned, the earliest first. */
export const AI_AUTOMATION_FREE_TIMES_MAX = 48;

/** ⚠ Model-facing (internal design notes): the tool as a booking case's turn sees it. */
export const AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY: ToolEntry = {
  name: AI_AUTOMATION_FREE_TIMES_TOOL,
  tier: 1,
  description: 'Read the owner\'s free times for booking on one day: the start times still open, in the owner\'s time'
    + ' zone. Read them before you offer or book a time, and offer only times it lists.',
  arg_schema: {
    type: 'object',
    required: ['day'],
    properties: {
      day: { type: 'string', description: 'The day, as YYYY-MM-DD, in the owner\'s time zone.' },
    },
  },
  topic_tags: ['booking'],
  classification: 'read',
  concurrency_safe: true,
  risk_tier: 'read',
};

/** Why the turn's free times were not read, before the gate (its own refusals are the reach's). */
export const AI_AUTOMATION_FREE_TIMES_WORDS = {
  bad_day: 'Give the day as YYYY-MM-DD.',
  past: 'That day has passed. Read a day from today on.',
  too_far: `Free times are read up to ${String(AI_AUTOMATION_FREE_TIMES_DAYS_AHEAD)} days ahead.`,
  not_booking: 'This automation makes no bookings, so it reads no free times.',
  no_app: 'The booking app is not installed, so its free times were not read.',
  no_account: 'The booking app has no connected account to read through, or more than one and none chosen as the'
    + ' default, so its free times were not read. The owner chooses it.',
  unreadable: 'The booking app\'s answer could not be read as free times, so none are listed.',
} as const;

export const BOOKING_DAY_NAMES = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'] as const;
export const validBookingDays = (days: unknown): days is number[] => Array.isArray(days)
  && days.length > 0 && days.length <= 7 && new Set(days).size === days.length
  && Array.from(days).every(n => Number.isInteger(n) && n >= 1 && n <= 7);
type DayChoice = Pick<AiAutomationBookingSetting, 'weekdays_only' | 'allowed_days'>;
export const bookingDays = (setting: DayChoice) => BOOKING_DAY_NAMES.map((_,i) => i+1)
  .filter(n => (!setting.weekdays_only || n <= 5) && (!setting.allowed_days || setting.allowed_days.includes(n)));
export const bookingDaysLabel = (setting: DayChoice) => {
  const days = bookingDays(setting);
  return days.length === 7 ? 'All available days' : days.join() === '1,2,3,4,5' ? 'Weekdays'
    : days.map(n => BOOKING_DAY_NAMES[n-1]).join(', ');
};
export const bookingDayAllowed = (setting: DayChoice, day: string): boolean => {
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay();
  return Number.isInteger(weekday) && bookingDays(setting).includes(weekday || 7);
};

export const bookingHourAllowed = (setting:Pick<AiAutomationBookingSetting,'afternoons_only'>, at:number, zone:string) => {
  if (!setting.afternoons_only) return true;
  try {
    const hour=Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:zone}).format(at));
    return hour>=12 && hour<17;
  } catch { return false; }
};

export const bookingLocalDay = (at: number, zone: string): string => {
  const format = (timeZone: string): string => new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(at));
  try { return format(zone); } catch { return format('UTC'); }
};

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const isoDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The day a turn asked for, checked against today in the owner's zone: from today, and not past how far ahead it
 *  reads. */
export const aiAutomationFreeTimesDay = (
  value: unknown, at: { readonly now: number; readonly zone: string },
): { readonly day: string } | { readonly refusal: string } => {
  const day = typeof value === 'string' ? value.trim() : '';
  const midnight = /^\d{4}-\d{2}-\d{2}$/u.test(day) ? Date.parse(`${day}T00:00:00Z`) : Number.NaN;
  if (!Number.isFinite(midnight) || isoDay(midnight) !== day) return { refusal: AI_AUTOMATION_FREE_TIMES_WORDS.bad_day };
  const today = bookingLocalDay(at.now, at.zone);
  if (day < today) return { refusal: AI_AUTOMATION_FREE_TIMES_WORDS.past };
  if (midnight - Date.parse(`${today}T00:00:00Z`) > AI_AUTOMATION_FREE_TIMES_DAYS_AHEAD * DAY_MS) {
    return { refusal: AI_AUTOMATION_FREE_TIMES_WORDS.too_far };
  }
  return { day };
};

/** The app's read of one day's free times, as Recued writes it from the setting. Each reads enough around the day that
 *  a time near midnight in any zone is among those read; the starts are then kept to the owner's day
 *  ({@link bookingDayFreeStarts}). Calendly reads only the future. */
export const bookingDayFreeTimesArgs = (input: {
  readonly booking: AiAutomationBookingSetting;
  readonly day: string;
  readonly now: number;
}): Readonly<Record<string, unknown>> => {
  const { booking, day } = input;
  const midnight = Date.parse(`${day}T00:00:00Z`);
  switch (booking.app) {
    case 'calcom':
      return {
        'query.eventTypeId': Number(booking.event_type), 'query.start': isoDay(midnight - DAY_MS),
        'query.end': isoDay(midnight + DAY_MS), 'query.timeZone': 'UTC',
      };
    case 'acuity':
      // Acuity lists a day's times in the calendar's own zone, which is the business's.
      return { 'query.appointmentTypeID': Number(booking.event_type), 'query.date': day };
    case 'calendly':
      return {
        'query.event_type': booking.event_type,
        'query.start_time': new Date(Math.max(midnight - 14 * HOUR_MS, input.now + 60_000)).toISOString(),
        'query.end_time': new Date(midnight + DAY_MS + 14 * HOUR_MS).toISOString(),
      };
  }
};

/** The free times of the owner's day, from what the app's read returned (inside `{ status, headers, result }`): each
 *  start still to come that falls on the day in the owner's zone, once, the earliest first, at most
 *  {@link AI_AUTOMATION_FREE_TIMES_MAX}. Undefined when what it returned is not a list of free times. */
export const bookingDayFreeStarts = (input: {
  readonly booking?: AiAutomationBookingSetting;
  readonly app: BookingFreeTimeReader;
  readonly day: string;
  readonly zone: string;
  readonly now: number;
  readonly returned: unknown;
}): readonly number[] | undefined => {
  if (input.booking && !bookingDayAllowed(input.booking, input.day)) return [];
  const starts = bookingFreeStarts(input.app, input.returned);
  if (starts === undefined) return undefined;
  return [...new Set(starts)]
    .filter((at) => at > input.now && bookingLocalDay(at, input.zone) === input.day && bookingHourAllowed(input.booking??{},at,input.zone))
    .sort((a, b) => a - b)
    .slice(0, AI_AUTOMATION_FREE_TIMES_MAX);
};

// ────────────────────────────────────────────────────────────────
// Make a booking through the grid (`case.book`, step 3b)
// ────────────────────────────────────────────────────────────────

/** D-410 part 5c, step 3b — the case's booking, made, moved or cancelled through the grid (the owner's ruling,
 *  2026-12-08: *"Through the grid"*). An AI automation's own tool, as `case.reply` is. */
export const AI_AUTOMATION_BOOK_TOOL = 'case.book';
export const AI_AUTOMATION_BOOK_ACTIONS = ['book', 'move', 'cancel'] as const;
export type AiAutomationBookAction = typeof AI_AUTOMATION_BOOK_ACTIONS[number];
export const isAiAutomationBookAction = (value: unknown): value is AiAutomationBookAction =>
  (AI_AUTOMATION_BOOK_ACTIONS as readonly unknown[]).includes(value);

/** The booking a case keeps, as its app answered: the app, the id it gave the booking, and its start. */
export interface AiAutomationBookingKept {
  readonly app: BookingFreeTimeReader;
  readonly id: string;
  readonly start: number;
}

/** ⚠ Model-facing (internal design notes): the tool as a booking case's turn sees it. */
export const AI_AUTOMATION_BOOK_TOOL_ENTRY: ToolEntry = {
  name: AI_AUTOMATION_BOOK_TOOL,
  tier: 1,
  description: 'Book, move or cancel this case\'s appointment at the owner\'s booking app, for the case\'s sender. Give'
    + ' what to do and, to book or move, a start time exactly as case.free_times listed it. Recued fills in whom it is'
    + ' for and which booking, and the owner\'s settings decide whether it goes now or waits for their approval. Call it'
    + ' on its own, and write your reply to the sender only once it has answered: when it refuses, nothing was booked,'
    + ' moved or cancelled, so never tell the sender it was.',
  arg_schema: {
    type: 'object',
    required: ['action'],
    properties: {
      action: {
        type: 'string', enum: [...AI_AUTOMATION_BOOK_ACTIONS],
        description: 'book a new appointment, move the case\'s booking to another time, or cancel it.',
      },
      start: { type: 'string', description: 'To book or move: the start time, exactly as case.free_times listed it.' },
    },
  },
  topic_tags: ['booking'],
  classification: 'write',
  concurrency_safe: false,
  risk_tier: 'write',
};

/** Why a booking call was not made, before the gate (the gate's own refusals are the free time's and the record's). */
export const AI_AUTOMATION_BOOK_WORDS = {
  not_booking: 'This automation makes no bookings.',
  bad_action: 'Say book, move or cancel.',
  no_start: 'Give the start time, exactly as case.free_times listed it.',
  bad_start: 'That start time has no time zone. Give it exactly as case.free_times listed it.',
  past: 'That time has passed.',
  // Measured (step 3c): "move or cancel it instead" had a turn move the sender's own booking to the second one's time.
  has_booking: 'Nothing was booked: this case keeps its one booking already. Another booking, for the sender or anyone'
    + ' else, is the owner\'s to make: tell the sender the owner will arrange it.',
  no_booking: 'This case has no booking to move or cancel.',
  other_app: 'This case\'s booking is at another app than the one the owner books on now, so it cannot be changed here.',
  calendly_move: 'Calendly cannot move a booking. Cancel it, then book the new time.',
  no_sender: 'This case has no sender to book for.',
  waiting: 'A booking of this case waits for the owner\'s answer. Wait for it.',
  gone: 'This case is not this automation\'s, so nothing was booked.',
  sender_not_checked: 'A booking is moved or cancelled only for a sender whose email passed its sender check, and this'
    + ' one did not. The owner can change it.',
  not_free: 'That time is not one of the free times. Read case.free_times for its day and choose a time it lists.',
  changed: 'This case\'s booking, or where the owner books, changed since this was decided, so nothing was sent.',
  no_app: 'The booking app is not installed, so nothing was booked.',
  no_account: 'The booking app has no connected account to book through, or more than one and none chosen as the'
    + ' default, so nothing was booked. The owner chooses it.',
} as const;

/** A booking's time as the owner reads it, in their zone ("Tue, 15 Dec 2026, 09:00", as the platform writes it). An
 *  unknown zone reads as UTC. */
export const bookingTimeWords = (at: number, zone: string): string => {
  const format = (timeZone: string): string => new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(at));
  try { return format(zone); } catch { return format('UTC'); }
};

/** An instant as ISO 8601 in a zone, with its offset ("2026-12-15T09:00:00-05:00"; "Z" for UTC), as the turn's free
 *  times write it. An unknown zone writes UTC. */
export const bookingIsoInZone = (at: number, zone: string): string => {
  const parts = (timeZone: string): Intl.DateTimeFormatPart[] => new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    second: '2-digit', timeZoneName: 'longOffset',
  }).formatToParts(new Date(at));
  let written: Intl.DateTimeFormatPart[];
  try { written = parts(zone); } catch { written = parts('UTC'); }
  const pick = (type: string): string => written.find((part) => part.type === type)?.value ?? '';
  const hour = pick('hour') === '24' ? '00' : pick('hour');
  const offset = /([+-])(\d{1,2}):?(\d{2})?/u.exec(pick('timeZoneName'));
  const zoned = offset === null ? 'Z'
    : `${offset[1]!}${offset[2]!.padStart(2, '0')}:${offset[3] ?? '00'}` === '+00:00' ? 'Z'
      : `${offset[1]!}${offset[2]!.padStart(2, '0')}:${offset[3] ?? '00'}`;
  return `${pick('year')}-${pick('month')}-${pick('day')}T${hour}:${pick('minute')}:${pick('second')}${zoned}`;
};

/** The app's call a case's booking makes, as Recued writes it: its op, by the ids the gate and the chat know it by,
 *  and its arguments. */
export interface AiAutomationBookingCall {
  readonly operation_id: string;
  readonly raw_op_id: string;
  readonly catalog_slug: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** A person's name as two parts, for an app that wants them (Acuity): the first word, and the rest. */
const nameParts = (name: string): { readonly first: string; readonly last: string } => {
  const words = name.trim().split(/\s+/u).filter((word) => word !== '');
  return { first: words[0] ?? '', last: words.slice(1).join(' ') };
};

/** The app's call for a case's booking: the action and the start the turn gave; whom it is for (the case's sender),
 *  what is booked (the setting), the zone (the owner's) and which booking (the one the case keeps), Recued's. A move
 *  or a cancel acts only on the booking the case keeps, at the app it was made at. */
export const aiAutomationBookingCall = (input: {
  readonly setting: AiAutomationBookingSetting;
  readonly action: AiAutomationBookAction;
  /** The start the turn gave, for a booking made or moved. */
  readonly start?: number;
  readonly sender: { readonly address: string; readonly name?: string };
  readonly zone: string;
  readonly kept?: AiAutomationBookingKept;
}): AiAutomationBookingCall | { readonly refusal: string } => {
  const { setting, action, sender, zone, kept } = input;
  const app = AI_AUTOMATION_BOOKING_APPS[setting.app];
  if (action === 'book' && kept !== undefined) return { refusal: AI_AUTOMATION_BOOK_WORDS.has_booking };
  if (action !== 'book') {
    if (kept === undefined) return { refusal: AI_AUTOMATION_BOOK_WORDS.no_booking };
    if (kept.app !== setting.app) return { refusal: AI_AUTOMATION_BOOK_WORDS.other_app };
  }
  if (action === 'move' && app.move === undefined) return { refusal: AI_AUTOMATION_BOOK_WORDS.calendly_move };
  const start = input.start;
  if (action !== 'cancel' && start === undefined) return { refusal: AI_AUTOMATION_BOOK_WORDS.no_start };
  if (action !== 'cancel' && start !== undefined &&
    (!bookingDayAllowed(setting, bookingLocalDay(start, zone)) || !bookingHourAllowed(setting, start, zone)))
    return { refusal: 'That start is outside the days or hours you chose.' };
  const operation_id = action === 'book' ? app.create : action === 'move' ? app.move! : app.cancel;
  const call = (args: Record<string, unknown>): AiAutomationBookingCall => ({
    operation_id, raw_op_id: operation_id.replace('/', '.'), catalog_slug: app.catalog_slug, args,
  });
  const name = sender.name !== undefined && sender.name.trim() !== '' ? sender.name.trim() : fallbackDisplayName(sender.address);
  switch (setting.app) {
    case 'calcom':
      if (action === 'book') {
        return call({
          'body.start': new Date(start!).toISOString(), 'body.eventTypeId': Number(setting.event_type),
          'body.attendee.name': name, 'body.attendee.email': sender.address, 'body.attendee.timeZone': zone,
        });
      }
      return action === 'move'
        ? call({ bookingUid: kept!.id, 'body.start': new Date(start!).toISOString() })
        : call({ bookingUid: kept!.id });
    case 'acuity': {
      // Acuity lists and books a day in its calendar's zone: the time is written in the owner's, with its offset.
      if (action === 'book') {
        const { first, last } = nameParts(name);
        return call({
          'body.datetime': bookingIsoInZone(start!, zone), 'body.appointmentTypeID': Number(setting.event_type),
          'body.firstName': first, 'body.lastName': last === '' ? first : last, 'body.email': sender.address, 'body.timezone': zone,
        });
      }
      return action === 'move'
        ? call({ appointment_id: Number(kept!.id), 'body.datetime': bookingIsoInZone(start!, zone), 'body.timezone': zone })
        : call({ appointment_id: Number(kept!.id) });
    }
    case 'calendly':
      return action === 'book'
        ? call({
          'body.event_type': setting.event_type, 'body.start_time': new Date(start!).toISOString(),
          'body.invitee.name': name, 'body.invitee.email': sender.address, 'body.invitee.timezone': zone,
        })
        : call({ uuid: kept!.id });
  }
};

/** Recued's declaration for a case's booking call, read where its arguments sit (`at`: a dot path prefix, '' for the
 *  call's own), and completed by its case: a booking made in a case settles its sender's request (`settles_from`), so
 *  its terms are whole and the automation's cell decides it, where one made outside a case asks every time. */
export const aiAutomationBookingTerms = (
  operation_id: string, at: string, settles_from: string | undefined,
): readonly OpTermDeclaration[] => (recuedBookingOpDeclaration(operation_id) ?? []).map((declaration) => {
  const moved = (source: OpRoleSource): OpRoleSource => ('arg' in source ? { arg: `${at}${source.arg}` } : source);
  return {
    ...declaration,
    ...(declaration.counterparty !== undefined
      ? { counterparty: { ...declaration.counterparty, ...(declaration.counterparty.from !== undefined ? { from: declaration.counterparty.from.map(moved) } : {}) } }
      : {}),
    ...(declaration.record !== undefined ? { record: { from: declaration.record.from.map(moved) } } : {}),
    ...(declaration.settles !== undefined
      ? { settles: { ...declaration.settles, from: moved(declaration.settles.from) } }
      : settles_from !== undefined && declaration.term === 'make_booking'
        ? { settles: { record: 'request' as const, from: { arg: settles_from } } }
        : {}),
    ...(declaration.prepared_elsewhere !== undefined
      ? { prepared_elsewhere: { ...declaration.prepared_elsewhere, args: Object.fromEntries(Object.entries(declaration.prepared_elsewhere.args)
        .map(([readArg, callArg]) => [readArg, `${at}${callArg}`])) } }
      : {}),
  };
});

/** Where each app's create names whom it books: what a booking made in a case settles, at the gate. */
export const AI_AUTOMATION_BOOKING_PERSON_ARG: Readonly<Record<BookingFreeTimeReader, string>> = {
  calcom: 'body.attendee.email', acuity: 'body.email', calendly: 'body.invitee.email',
};

/** What the app answered a case's booking call with (inside `{ status, headers, result }`): the booking's id and its
 *  start, as the app keeps them; undefined when the answer does not say. Cal.com moves a booking to a new one, with
 *  its own id; Calendly's answer names its event, whose uuid is what a cancel takes, and not its start, which is the one
 *  asked for. A cancel keeps nothing. */
export const aiAutomationBookingMadeOf = (input: {
  readonly app: BookingFreeTimeReader;
  readonly action: AiAutomationBookAction;
  readonly returned: unknown;
  /** The start asked for, which the app booked when it answered without one. */
  readonly asked?: number;
}): { readonly id: string; readonly start: number } | undefined => {
  if (input.action === 'cancel') return undefined;
  const result = valueAtPath(input.returned, 'result');
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() !== '' && value.length <= 256 ? value.trim()
      : typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  switch (input.app) {
    case 'calcom': {
      // A raw operation can return the full API envelope, including after approval.
      const booking = calComPayload(result);
      const id = text(valueAtPath(booking, 'uid'));
      const start = bookingInstant(valueAtPath(booking, 'start'));
      return id !== undefined && start !== undefined ? { id, start } : undefined;
    }
    case 'acuity': {
      const id = text(valueAtPath(result, 'id'));
      const start = bookingInstant(valueAtPath(result, 'datetime'));
      return id !== undefined && start !== undefined ? { id, start } : undefined;
    }
    case 'calendly': {
      const event = text(valueAtPath(result, 'resource.event'));
      const uuid = event === undefined ? undefined : /\/scheduled_events\/([A-Za-z0-9-]{1,64})$/u.exec(event)?.[1];
      return uuid !== undefined && input.asked !== undefined ? { id: uuid, start: input.asked } : undefined;
    }
  }
};

/** D-410 part 5c, step 3b — a source with its incident rank raised to at least `rank`, never lowered (§2's floors):
 *  the same source when it is at that rank already or above it, or carries no automation. */
export const aiAutomationSourceRaisedTo = (source: ExecutionSource, rank: IncidentRank): ExecutionSource => {
  if (source.channel !== 'reactive' || source.actor !== 'system' || source.goal !== undefined) return source;
  const automation = aiAutomationOf(source);
  if (automation === undefined || INCIDENT_RANKS.indexOf(automation.incident_rank) >= INCIDENT_RANKS.indexOf(rank)) return source;
  return { ...source, ai_automation: { ...automation, incident_rank: rank } };
};

/** D-410 part 5c, step 3b — a booking moved or cancelled for the same day, in the owner's zone, is at least Important
 *  (§2): the day is its app's, read from the booking the case keeps, never the email's. */
export const aiAutomationBookingSameDay = (kept: AiAutomationBookingKept, at: { readonly now: number; readonly zone: string }): boolean =>
  bookingLocalDay(kept.start, at.zone) === bookingLocalDay(at.now, at.zone);

// ────────────────────────────────────────────────────────────────
// Where its bookings go, chosen on its page (step 4a)
// ────────────────────────────────────────────────────────────────

/** D-410 part 5c, step 4a — what each app can book, read live for the owner's choice on the automation's page: the
 *  pack's own read of its event or appointment types. Calendly lists a user's: its own `user.me` names the user first. */
export const AI_AUTOMATION_BOOKING_TYPE_READS: Readonly<Record<BookingFreeTimeReader, {
  readonly op: string;
  /** A read made first, whose answer names what the list needs (Calendly's user). */
  readonly first?: { readonly op: string; readonly takes: string; readonly from: string };
}>> = {
  calcom: { op: 'event_type.search' },
  acuity: { op: 'appointment_type.search' },
  calendly: { op: 'event_type.list', first: { op: 'user.me', takes: 'query.user', from: 'result.resource.uri' } },
};

/** `ai_automation.booking.types` — what an app can book, for an automation's page. */
export interface AiAutomationBookingTypesRequest {
  readonly automation_id: string;
  readonly app: BookingFreeTimeReader;
}

/** The paired owner can choose an appointment type before creating an automation. */
export type AiAutomationBookingChoicesRequest = AiAutomationBookingTypesRequest
  | { readonly for_setup: true; readonly app: BookingFreeTimeReader };

/** One thing an app books, by the id the setting keeps and the name the owner reads. */
export interface AiAutomationBookingType {
  readonly id: string;
  readonly name: string;
}

/** What an app can book, or why it was not read, in the owner's words. */
export type AiAutomationBookingTypes =
  | { readonly app: BookingFreeTimeReader; readonly types: readonly AiAutomationBookingType[] }
  | { readonly app: BookingFreeTimeReader; readonly unavailable: string };

/** At most this many, in the app's order. */
export const AI_AUTOMATION_BOOKING_TYPES_MAX = 100;

/** Why what an app books was not read, in the owner's words. */
export const AI_AUTOMATION_BOOKING_TYPES_WORDS = {
  not_installed: (app: string) => `${app} is not installed. Install its pack, then choose what it books.`,
  no_account: (app: string) => `${app} has no connected account, or more than one and none chosen as the default. Connect it in Connections.`,
  unreadable: (app: string) => `${app} did not say what it books. Try again, or look at its connection.`,
} as const;

/** What an app's read of its types returned (inside `{ status, headers, result }`), as the owner chooses among them:
 *  each one still offered, by its id and its name. Undefined when the answer is not a list of them. */
export const aiAutomationBookingTypesOf = (
  app: BookingFreeTimeReader, returned: unknown,
): readonly AiAutomationBookingType[] | undefined => {
  const result = valueAtPath(returned, 'result');
  const items = Array.isArray(result) ? result
    : app === 'calendly' && Array.isArray(valueAtPath(result, 'collection')) ? valueAtPath(result, 'collection') as unknown[] : undefined;
  if (items === undefined) return undefined;
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() !== '' ? value.trim()
      : typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  const types: AiAutomationBookingType[] = [];
  for (const item of items) {
    if (item === null || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (record.active === false || record.hidden === true) continue;
    const id = text(app === 'calendly' ? record.uri : record.id);
    const name = text(app === 'calcom' ? record.title ?? record.slug : record.name);
    if (id === undefined || name === undefined) continue;
    // Only what the setting can keep: Cal.com's and Acuity's a number, Calendly's its URI.
    if ('error' in (parseAiAutomationBookingSetting({ app, event_type: id }) as object)) continue;
    types.push({ id, name });
    if (types.length >= AI_AUTOMATION_BOOKING_TYPES_MAX) break;
  }
  return types;
};
