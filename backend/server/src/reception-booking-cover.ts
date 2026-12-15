import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DAY_MS, RpcError, outlookBookingCalendarKey,
  type AvailabilityRawCalendarEvent, type BookingCoverApplyRequest, type BookingCoverApplyResult,
  type BookingCoverAppointment, type BookingCoverReview, type BookingCoverScope, type SchedulingLinkHost,
} from '@recued/contracts';
import { commitLocalTransaction } from './local-transaction.js';
import { bookingOverlapsClosedDates } from './reception-closure-calendars.js';
import type { SchedulingCalendarEventsReader } from './ports/reception/scheduling-calendar-reader.js';
import { parseSchedulingLinkConfig } from './ports/reception/transformations/scheduling-link.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

const MAX_WINDOW = 31 * DAY_MS;
const MAX_APPOINTMENTS = 100;
const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const REVISION = /^[a-f0-9]{64}$/;
const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (message = 'The booking or team changed. Review coverage again.'): never => {
  throw new RpcError('booking_cover_changed', message, 409);
};
const hash = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const validText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value;
const sameHost = (a: SchedulingLinkHost, b: SchedulingLinkHost): boolean =>
  a.email.toLowerCase() === b.email.toLowerCase() && outlookBookingCalendarKey(a.calendar) === outlookBookingCalendarKey(b.calendar);

const scopeFor = (input: BookingCoverScope): BookingCoverScope => {
  if (!input || !validText(input.endpoint_id, 160) || !validText(input.absent_email, 254)
    || !Number.isSafeInteger(input.start_at) || !Number.isSafeInteger(input.end_at)
    || !Number.isFinite(new Date(input.start_at).getTime()) || !Number.isFinite(new Date(input.end_at).getTime())
    || input.end_at <= input.start_at || input.end_at - input.start_at > MAX_WINDOW) {
    return bad('Choose a teammate and an absence window of up to 31 days.');
  }
  return { endpoint_id: input.endpoint_id, absent_email: input.absent_email.toLowerCase(),
    start_at: input.start_at, end_at: input.end_at };
};

const coversWindow = (busy: readonly AvailabilityRawCalendarEvent[], from: number, to: number): boolean => {
  let through = from;
  for (const interval of [...busy].sort((a, b) => a.start_at - b.start_at)) {
    if (interval.start_at > through) break;
    through = Math.max(through, interval.end_at);
    if (through >= to) return true;
  }
  return false;
};

export const createReceptionBookingCover = (deps: {
  db: Database.Database;
  endpoints: Pick<PublicEndpointRegistryStore, 'findById'>;
  work: Pick<WorkEntityStore, 'readBooking' | 'listReceptionConfirmedBookings' | 'receptionBookingHosts'>;
  calendars: Pick<SchedulingCalendarEventsReader, 'listOutlookComplete' | 'readClosureCalendar'>;
  now: () => number;
}) => {
  const { db, endpoints, work, calendars, now } = deps;
  const assignments = work.receptionBookingHosts;
  db.exec(`CREATE TABLE IF NOT EXISTS reception_booking_cover_receipt (
    request_id TEXT PRIMARY KEY, endpoint_id TEXT NOT NULL, actor_instance_id TEXT NOT NULL,
    input_hash TEXT NOT NULL, result TEXT NOT NULL
  )`);
  const receipt = db.prepare<[string], { input_hash: string; result: string }>(
    'SELECT input_hash,result FROM reception_booking_cover_receipt WHERE request_id=?');
  const record = db.prepare('INSERT INTO reception_booking_cover_receipt (request_id,endpoint_id,actor_instance_id,input_hash,result) VALUES (?,?,?,?,?)');

  const prepare = (scope: BookingCoverScope, at: number) => {
    const endpoint = endpoints.findById(scope.endpoint_id);
    const config = endpoint?.kind === 'scheduling_link' && endpoint.revoked_at === null
      ? parseSchedulingLinkConfig(endpoint.metadata) : null;
    if (!config?.team) return changed('This scheduling link no longer has a booking team.');
    const team = config.team;
    const absent = team.hosts.find(host => host.email.toLowerCase() === scope.absent_email);
    if (!absent) return changed('The selected teammate is no longer on this booking team.');
    const timezone = config.available_window_definition.tz;
    const start = Math.max(scope.start_at, at);
    if (start >= scope.end_at) return bad('Choose an absence window that includes upcoming times.');
    const busy = calendars.listOutlookComplete?.(absent.calendar, {
      window_start: start, window_end: scope.end_at, timezone,
    }, 512);
    if (!busy) return changed('The teammate’s Outlook calendar could not be checked for the whole window. Refresh it and try again.');
    if (!coversWindow(busy, start, scope.end_at))
      return bad('Block the selected absence window as Busy in this teammate’s Outlook calendar, then review again.');
    const closure = config.closure_calendar_id === undefined ? null : calendars.readClosureCalendar?.(config.closure_calendar_id);
    if (config.closure_calendar_id !== undefined && !closure) return changed('The booking link’s closure calendar is unavailable.');
    const closed = closure?.closed_dates ?? [];
    const checkLocal = config.check_local_calendar === true;
    const replacements = team.hosts.filter(host => !sameHost(host, absent));
    const appointments = work.listReceptionConfirmedBookings({
      endpoint_id: scope.endpoint_id, window_start: start, window_end: scope.end_at,
    }).flatMap(slot => {
      if (slot.start_at < at) return [];
      const previous = assignments.assignment(slot.booking_id);
      if (!previous || !sameHost(previous.host, absent)) return [];
      const booking = work.readBooking(slot.booking_id);
      if (!booking) return [];
      const revision = hash([scope, team, timezone, checkLocal, config.closure_calendar_id ?? null,
        slot.booking_id, slot.start_at, slot.end_at, booking.updated_at, previous]);
      const candidates = bookingOverlapsClosedDates(closed, slot, timezone) ? []
        : replacements.filter(host => assignments.free(host, slot, timezone, checkLocal, slot.booking_id));
      return [{ slot, revision, previous, candidates }];
    });
    if (appointments.length > MAX_APPOINTMENTS) return bad('Choose a shorter absence window to review at most 100 appointments.');
    appointments.sort((a, b) => a.slot.start_at - b.slot.start_at || a.slot.booking_id.localeCompare(b.slot.booking_id));
    return { team, timezone, appointments, checkLocal };
  };

  return {
    review(input: BookingCoverScope): BookingCoverReview {
      const scope = scopeFor(input);
      const { timezone, appointments } = prepare(scope, now());
      return {
        time_zone: timezone,
        appointments: appointments.map(({ slot, revision, candidates }): BookingCoverAppointment => ({
          ...slot, revision, candidates: candidates.map(({ email, name }) => ({ email: email.toLowerCase(), name })),
        })),
      };
    },
    apply(input: BookingCoverApplyRequest, actor: string): BookingCoverApplyResult {
      const scope = scopeFor(input);
      if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)
        || !Array.isArray(input.transfers) || !input.transfers.length || input.transfers.length > MAX_APPOINTMENTS)
        return bad('Select the bookings and their covering teammates.');
      const selected = Array.from(input.transfers, transfer => {
        if (!transfer || !validText(transfer.booking_id, 160) || typeof transfer.revision !== 'string' || !REVISION.test(transfer.revision)
          || !validText(transfer.replacement_email, 254)) return bad('Review each selected booking and its replacement.');
        return { booking_id: transfer.booking_id, revision: transfer.revision, replacement_email: transfer.replacement_email.toLowerCase() };
      }).sort((a, b) => a.booking_id.localeCompare(b.booking_id));
      if (new Set(selected.map(transfer => transfer.booking_id)).size !== selected.length) return bad('Select each booking once.');
      const inputHash = hash([actor, scope, selected]);
      return commitLocalTransaction(db, () => {
        const prior = receipt.get(input.request_id);
        if (prior) return prior.input_hash === inputHash ? JSON.parse(prior.result) as BookingCoverApplyResult : changed();
        const at = now();
        const { team, timezone, appointments, checkLocal } = prepare(scope, at);
        const byId = new Map(appointments.map(appointment => [appointment.slot.booking_id, appointment]));
        const transfers = selected.map(choice => {
          const row = byId.get(choice.booking_id);
          if (!row || row.revision !== choice.revision) return changed();
          const replacement = row.candidates.find(host => host.email.toLowerCase() === choice.replacement_email);
          // Earlier transfers in this batch may occupy a replacement who was
          // free during review. Recheck against the immediate transaction.
          if (!replacement || !assignments.free(replacement, row.slot, timezone, checkLocal, choice.booking_id))
            return changed(`There is no longer coverage for “${row.slot.title}” at its booked time. Review again.`);
          assignments.transfer(choice.booking_id, row.previous, {
            host: replacement, sender: team.sender_mail_instance, time_zone: timezone,
          }, row.slot, at);
          return {
            booking_id: choice.booking_id, start_at: row.slot.start_at, end_at: row.slot.end_at,
            previous_host: row.previous.host.name, new_host: replacement.name,
          };
        });
        const result = { transfers, recorded_at: at };
        record.run(input.request_id, scope.endpoint_id, actor, inputHash, JSON.stringify(result));
        return result;
      });
    },
  };
};
export type ReceptionBookingCover = ReturnType<typeof createReceptionBookingCover>;
