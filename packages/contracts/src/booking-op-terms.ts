/** D-410 part 5c, step 1 — Make a booking on Recued's booking packs, and the free-time check (§7.5, §12 part 5c).
 *
 *  Cal.com's `booking.create`, `booking.reschedule` and `booking.cancel`, Acuity's `appointment.create`,
 *  `appointment.reschedule` and `appointment.cancel`, and Calendly's `event.invitee.create` and `event.cancel` are Make a
 *  booking. Held here, by operation id, for slice 2's and slice 8's reason (`RECUED_VENDOR_OP_DECLARATIONS`): a pack whose
 *  ops carry terms needs a server that reads them. Explicit terms in a pack still win (`operationTermsOf`).
 *
 *  A booking made names its person; one moved or cancelled names only the booking, so its person is read from the
 *  booking before the call (Prepared elsewhere), and in a case it must be the case's sender (a refusal of who, §7). A
 *  booking moved or cancelled must still be one that can be: one cancelled already, or turned down, is refused.
 *
 *  Outside a case, a booking made settles no request, and a cancel cannot be undone, so each is incomplete and asks
 *  every time; a case's own booking declares what its case fixes (step 3).
 *
 *  ⛔ THE FREE-TIME CHECK (§7.5). Before a booking is made or moved, Recued reads the vendor's free times for the time it
 *  asks for, fresh, through the pack's own read, and refuses a time that is not one of them, before any cell or ask,
 *  whoever makes the call. Each vendor's API refuses such a time too, so this only says it first, in the owner's words,
 *  and before anyone is asked. Acuity books past its free times when a call sets `admin`: an AI automation's call that
 *  sets it is refused, and the owner's own is not checked, since the owner asked for that. */
import { argAtPath, opTermRefusalOf, valueAtPath, type OpTermRefusal } from './op-term-checks.js';
import type { OpRoleSource, OpTermDeclaration } from './op-terms.js';

/** D-410 §12f. The raw API operation may still carry the vendor envelope. Keep
 * the same checks on that response and on the pack's result_path projection. */
export const calComPayload = (result: unknown): unknown =>
  valueAtPath(result, 'status') === 'success' ? valueAtPath(result, 'data') : result;

/** Both the attendee check and the event type for the free-time check read that booking. */
export const bookingTermRecord = (op: string | undefined, record: unknown): unknown => {
  if (op !== 'recued-core/calcom.booking.read' || record === null
    || typeof record !== 'object' || !('result' in record)) return record;
  return { ...record, result: calComPayload(record.result) };
};

/** Cal.com: a booking, as its pack's `booking.read` returns it (in the executor's `{ status, headers, result }`). */
const CALCOM_BOOKING = { op: 'booking.read', args: { bookingUid: 'bookingUid' } } as const;
const CALCOM_SETTLES = {
  record: 'booking', from: { arg: 'bookingUid' },
  read: {
    ...CALCOM_BOOKING, record_at: 'result',
    conditions: [{
      field: 'status', in: ['accepted', 'pending'],
      says: 'The booking cannot be moved or cancelled: it is cancelled already, or was turned down.',
      fix: 'Look at the booking at Cal.com.',
    }],
  },
} as const;
/** Acuity: an appointment, as its pack's `appointment.read` returns it. */
const ACUITY_APPOINTMENT = { op: 'appointment.read', args: { appointment_id: 'appointment_id' } } as const;
const ACUITY_SETTLES = {
  record: 'booking', from: { arg: 'appointment_id' },
  read: {
    ...ACUITY_APPOINTMENT, record_at: 'result',
    conditions: [{
      field: 'canceled', is: false, says: 'The appointment is cancelled already.', fix: 'Look at the appointment in Acuity Scheduling.',
    }],
  },
} as const;

export const RECUED_BOOKING_OP_DECLARATIONS: Readonly<Record<string, readonly OpTermDeclaration[]>> = {
  // Cal.com: a booking made for its attendee, at its start; undone by cancelling it.
  'recued-core/calcom.booking.create': [{
    term: 'make_booking',
    counterparty: { kind: 'person', from: [{ arg: 'body.attendee.email' }] },
    record: { from: [{ arg: 'body.start' }] },
    undo: { op: 'booking.cancel' },
  }],
  // Moved: the booking's attendee, read from it; undone by moving it back.
  'recued-core/calcom.booking.reschedule': [{
    term: 'make_booking',
    prepared_elsewhere: CALCOM_BOOKING,
    counterparty: { kind: 'person', from: [{ read: 'result.attendees.0.email' }] },
    record: { from: [{ arg: 'bookingUid' }] },
    settles: CALCOM_SETTLES,
    undo: { op: 'booking.reschedule' },
  }],
  // Cancelled: nothing undoes it, since the time may be booked by someone else at once.
  'recued-core/calcom.booking.cancel': [{
    term: 'make_booking',
    prepared_elsewhere: CALCOM_BOOKING,
    counterparty: { kind: 'person', from: [{ read: 'result.attendees.0.email' }] },
    record: { from: [{ arg: 'bookingUid' }] },
    settles: CALCOM_SETTLES,
  }],
  // Acuity: an appointment made for the person it names, at its time; undone by cancelling it.
  'recued-core/acuity.appointment.create': [{
    term: 'make_booking',
    counterparty: { kind: 'person', from: [{ arg: 'body.email' }] },
    record: { from: [{ arg: 'body.datetime' }] },
    undo: { op: 'appointment.cancel' },
  }],
  'recued-core/acuity.appointment.reschedule': [{
    term: 'make_booking',
    prepared_elsewhere: ACUITY_APPOINTMENT,
    counterparty: { kind: 'person', from: [{ read: 'result.email' }] },
    record: { from: [{ arg: 'appointment_id' }] },
    settles: ACUITY_SETTLES,
    undo: { op: 'appointment.reschedule' },
  }],
  'recued-core/acuity.appointment.cancel': [{
    term: 'make_booking',
    prepared_elsewhere: ACUITY_APPOINTMENT,
    counterparty: { kind: 'person', from: [{ read: 'result.email' }] },
    record: { from: [{ arg: 'appointment_id' }] },
    settles: ACUITY_SETTLES,
  }],
  // Calendly: an invitee booked into an event type, at its start; undone by cancelling the event it makes.
  'recued-core/calendly.event.invitee.create': [{
    term: 'make_booking',
    counterparty: { kind: 'person', from: [{ arg: 'body.invitee.email' }] },
    record: { from: [{ arg: 'body.start_time' }] },
    undo: { op: 'event.cancel' },
  }],
  // A scheduled event cancelled: its invitee, read from its invitees; the event, read for whether it is active.
  'recued-core/calendly.event.cancel': [{
    term: 'make_booking',
    prepared_elsewhere: { op: 'event.invitee.list', args: { uuid: 'uuid' } },
    counterparty: { kind: 'person', from: [{ read: 'result.0.email' }] },
    record: { from: [{ arg: 'uuid' }] },
    settles: {
      record: 'booking', from: { arg: 'uuid' },
      read: {
        op: 'event.read', args: { uuid: 'uuid' }, record_at: 'result.resource',
        conditions: [{ field: 'status', is: 'active', says: 'The event is cancelled already.', fix: 'Look at the event in Calendly.' }],
      },
    },
  }],
};

/** Recued's own declaration for one of its booking packs' ops, by the op's id, if it holds one. */
export const recuedBookingOpDeclaration = (operationId: unknown): readonly OpTermDeclaration[] | undefined =>
  typeof operationId === 'string' && Object.prototype.hasOwnProperty.call(RECUED_BOOKING_OP_DECLARATIONS, operationId)
    ? RECUED_BOOKING_OP_DECLARATIONS[operationId] : undefined;

// ════════════════════════════════════════════════════════════════
// The free-time check
// ════════════════════════════════════════════════════════════════

/** Whose free times are read, each read and answered its own way. */
export type BookingFreeTimeReader = 'calcom' | 'acuity' | 'calendly';

export const BOOKING_APP_NAMES: Readonly<Record<BookingFreeTimeReader, string>> = {
  calcom: 'Cal.com', acuity: 'Acuity Scheduling', calendly: 'Calendly',
};

/** The read of a booking op's free times, before the call. */
export interface BookingFreeTimeRead {
  readonly reader: BookingFreeTimeReader;
  /** One of the pack's reads that lists the free times. */
  readonly op: string;
  /** The call's argument holding the time it books. */
  readonly at: OpRoleSource;
  /** What is booked (an event type, an appointment type), from the call or from the booking read before it. */
  readonly type: OpRoleSource;
  /** Acuity: the appointment a move leaves, which its free times must not count as taken. */
  readonly ignore?: OpRoleSource;
  /** Acuity's `admin`: set, the call books past the free times. */
  readonly past_free?: { readonly arg: string };
}

export const RECUED_BOOKING_FREE_TIMES: Readonly<Record<string, BookingFreeTimeRead>> = {
  'recued-core/calcom.booking.create': { reader: 'calcom', op: 'slot.search', at: { arg: 'body.start' }, type: { arg: 'body.eventTypeId' } },
  'recued-core/calcom.booking.reschedule': {
    reader: 'calcom', op: 'slot.search', at: { arg: 'body.start' }, type: { read: 'result.eventTypeId' },
  },
  'recued-core/acuity.appointment.create': {
    reader: 'acuity', op: 'availability.time.search', at: { arg: 'body.datetime' }, type: { arg: 'body.appointmentTypeID' },
    past_free: { arg: 'query.admin' },
  },
  'recued-core/acuity.appointment.reschedule': {
    reader: 'acuity', op: 'availability.time.search', at: { arg: 'body.datetime' }, type: { read: 'result.appointmentTypeID' },
    ignore: { arg: 'appointment_id' }, past_free: { arg: 'query.admin' },
  },
  'recued-core/calendly.event.invitee.create': {
    reader: 'calendly', op: 'event_type.available_times', at: { arg: 'body.start_time' }, type: { arg: 'body.event_type' },
  },
};

/** The free-time read of a booking op, by its id, if Recued holds one. */
export const recuedBookingFreeTime = (operationId: unknown): BookingFreeTimeRead | undefined =>
  typeof operationId === 'string' && Object.prototype.hasOwnProperty.call(RECUED_BOOKING_FREE_TIMES, operationId)
    ? RECUED_BOOKING_FREE_TIMES[operationId] : undefined;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A time as the vendors write one, with its zone (`Z`, `+01:00`, or Acuity's `-0800`): the instant, or undefined for
 *  one with no zone, which names no instant. */
export const bookingInstant = (value: unknown): number | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const zoned = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})$/u.exec(text);
  if (zoned === null) return undefined;
  // ISO 8601 writes an offset with its colon; Node reads Acuity's `-0800` without one, stricter engines do not.
  const zone = zoned[2] === 'Z' ? 'Z' : zoned[2]!.includes(':') ? zoned[2]! : `${zoned[2]!.slice(0, 3)}:${zoned[2]!.slice(3)}`;
  const at = Date.parse(`${zoned[1]!}${zone}`);
  return Number.isFinite(at) ? at : undefined;
};

const roleValue = (source: OpRoleSource, args: Readonly<Record<string, unknown>>, prepared: unknown): unknown =>
  'arg' in source ? argAtPath(args, source.arg) : valueAtPath(prepared, source.read);

const isoDate = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** What the check does before it reads: nothing for a call that books past the free times on the owner's word; a
 *  refusal for a time it cannot check, one past, or an AI automation's call past the free times; else the read's
 *  arguments, and the instant asked for. */
export type BookingFreeTimePlan =
  | { readonly skip: true }
  | { readonly refusal: OpTermRefusal }
  | { readonly args: Readonly<Record<string, unknown>>; readonly at: number };

export const bookingFreeTimePlan = (input: {
  readonly read: BookingFreeTimeRead;
  readonly args: Readonly<Record<string, unknown>>;
  /** What the booking read returned before the call, for a move (its type). */
  readonly prepared?: unknown;
  readonly now: number;
  /** The call is an AI automation's. */
  readonly automation: boolean;
}): BookingFreeTimePlan => {
  const { read, args } = input;
  const app = BOOKING_APP_NAMES[read.reader];
  const refuse = (says: string, fix?: string): BookingFreeTimePlan => ({
    refusal: opTermRefusalOf('not_free', 'make_booking', { kind: 'booking', read_op: read.op }, { says, ...(fix !== undefined ? { fix } : {}) }),
  });
  const pastFree = read.past_free === undefined ? undefined : argAtPath(args, read.past_free.arg);
  if (pastFree === true || pastFree === 'true') {
    return input.automation
      ? refuse(`An AI automation books only free times, and this call books past those at ${app}.`,
        `Book that time yourself in ${app}, or let it book one of the free times.`)
      : { skip: true };
  }
  const asked = roleValue(read.at, args, input.prepared);
  const at = bookingInstant(asked);
  if (at === undefined) {
    return refuse(`That time has no time zone, so Recued cannot check it against the free times at ${app}.`,
      'Give the time with its zone, such as 2026-12-08T09:00:00Z, then try again.');
  }
  if (at <= input.now) return refuse('That time has passed.');
  const type = roleValue(read.type, args, input.prepared);
  if (type === undefined || type === null || type === '') {
    return refuse(`Recued cannot tell what is booked at ${app}, so it cannot read its free times.`,
      'Name what is booked, then try again.');
  }
  switch (read.reader) {
    case 'calcom':
      // A span of days around it, in UTC, so a time near midnight anywhere is among those read.
      return { at, args: { 'query.eventTypeId': type, 'query.start': isoDate(at - DAY), 'query.end': isoDate(at + DAY), 'query.timeZone': 'UTC' } };
    case 'acuity': {
      // Its day as written, in the zone it was written in: Acuity lists a day's times in the calendar's own zone.
      const ignore = read.ignore === undefined ? undefined : roleValue(read.ignore, args, input.prepared);
      return {
        at,
        args: {
          'query.appointmentTypeID': type, 'query.date': String(asked).trim().slice(0, 10),
          ...(ignore !== undefined && ignore !== null && ignore !== '' ? { 'query.ignoreAppointmentIDs[]': ignore } : {}),
        },
      };
    }
    case 'calendly':
      // Calendly reads only the future, and at most a week at once: half a day either side of it.
      return {
        at,
        args: {
          'query.event_type': type, 'query.start_time': new Date(Math.max(at - 12 * HOUR, input.now + 60_000)).toISOString(),
          'query.end_time': new Date(at + 12 * HOUR).toISOString(),
        },
      };
  }
};

/** Each free time's start, as the vendor's read returns them (inside `{ status, headers, result }`), or undefined when
 *  what it returned is not a list of free times. */
export const bookingFreeStarts = (reader: BookingFreeTimeReader, returned: unknown): readonly number[] | undefined => {
  const raw = valueAtPath(returned, 'result');
  const result = reader === 'calcom' ? calComPayload(raw) : raw;
  const starts = (items: unknown, field: string, free?: (item: Record<string, unknown>) => boolean): number[] | undefined => {
    if (!Array.isArray(items)) return undefined;
    return items.flatMap((item) => {
      if (typeof item === 'string') return [bookingInstant(item)].filter((at): at is number => at !== undefined);
      if (item === null || typeof item !== 'object') return [];
      const record = item as Record<string, unknown>;
      if (free !== undefined && !free(record)) return [];
      const at = bookingInstant(record[field]);
      return at === undefined ? [] : [at];
    });
  };
  switch (reader) {
    case 'calcom': {
      // `{ "2026-12-08": [{ start }] }`, or an older API's `{ slots: { "2026-12-08": [{ time }] } }`.
      const days = result !== null && typeof result === 'object' && !Array.isArray(result)
        && (result as Record<string, unknown>).slots !== undefined ? (result as Record<string, unknown>).slots : result;
      if (days === null || typeof days !== 'object' || Array.isArray(days)) return undefined;
      const all: number[] = [];
      for (const day of Object.values(days as Record<string, unknown>)) {
        if (!Array.isArray(day)) return undefined;
        for (const item of day) {
          const field = item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : undefined;
          const at = bookingInstant(typeof item === 'string' ? item : field?.start ?? field?.time);
          if (at !== undefined) all.push(at);
        }
      }
      return all;
    }
    case 'acuity':
      // `[{ time, slotsAvailable }]`: a time with no slot left is not free.
      return starts(result, 'time', (item) => item.slotsAvailable === undefined || Number(item.slotsAvailable) > 0);
    case 'calendly':
      // `[{ status: 'available', start_time }]`.
      return starts(Array.isArray(result) ? result : valueAtPath(result, 'collection'),
        'start_time', (item) => item.status === 'available');
  }
};

/** The refusal for a time the vendor's free times do not hold, or undefined for one they do. */
export const bookingFreeTimeRefusal = (input: {
  readonly read: BookingFreeTimeRead;
  readonly at: number;
  /** What the read returned, as Recued's check reads return it. */
  readonly listed: { readonly found: true; readonly record: unknown } | { readonly found: false } | { readonly unreadable: string };
}): OpTermRefusal | undefined => {
  const { read } = input;
  const app = BOOKING_APP_NAMES[read.reader];
  const record = { kind: 'booking' as const, read_op: read.op };
  const starts = 'record' in input.listed ? bookingFreeStarts(read.reader, input.listed.record) : 'found' in input.listed ? [] : undefined;
  if (starts === undefined) {
    return opTermRefusalOf('not_free', 'make_booking', record, {
      says: `Recued could not read the free times at ${app}, so it cannot check that time.`,
      fix: `Make ${app} readable to Recued, then try again.`,
    });
  }
  if (starts.some((start) => start === input.at)) return undefined;
  return opTermRefusalOf('not_free', 'make_booking', record, { says: `That time is not one of the free times at ${app}.` });
};

