import type {
  AvailabilityRawCalendarEvent, OutlookBookingCalendarOption, OutlookBookingCalendarRef, SchedulingLinkConfig, SchedulingLinkHost, WorkingDayCalendar,
} from '@recued/contracts';
import type { BookingWaitlistBusyReader } from '../../reception-booking-waitlist.js';

interface SchedulingCalendarWindow {
  window_start: number;
  window_end: number;
  timezone: string;
}

interface SchedulingBookingWindow {
  endpoint_id: string;
  window_start: number;
  window_end: number;
  exclude_booking_id?: string;
}

export interface SchedulingCalendarEventsReader {
  /** Read only busy intervals. A missing or unreadable source returns null. */
  list(input: SchedulingCalendarWindow): ReadonlyArray<AvailabilityRawCalendarEvent> | null;
  /** Times occupied by confirmed bookings from the selected scheduling link. */
  listLinkBookings?(input: SchedulingBookingWindow): ReadonlyArray<AvailabilityRawCalendarEvent> | null;
  listUnassignedLinkBookings?(input: SchedulingBookingWindow): ReadonlyArray<AvailabilityRawCalendarEvent> | null;
  outlookCalendars?(): readonly OutlookBookingCalendarOption[];
  listOutlook?(ref: OutlookBookingCalendarRef, input: SchedulingCalendarWindow): ReadonlyArray<AvailabilityRawCalendarEvent> | null;
  /** Requires fresh sync coverage of the whole window and a complete busy result. */
  listOutlookComplete?(ref: OutlookBookingCalendarRef, input: SchedulingCalendarWindow, maxRows: number): ReadonlyArray<AvailabilityRawCalendarEvent> | null;
  teamMailboxes?(): readonly string[];
  assignedHost?(booking_id: string): SchedulingLinkHost | null;
  listHostBookings?(host: SchedulingLinkHost, bounds: Omit<SchedulingBookingWindow, 'endpoint_id'>): ReadonlyArray<AvailabilityRawCalendarEvent>;
  listClosureCalendars?(): readonly WorkingDayCalendar[];
  readClosureCalendar?(id: string): WorkingDayCalendar | null;
}

export const UNAVAILABLE_SCHEDULING_CALENDAR_READER: SchedulingCalendarEventsReader = {
  list: () => null,
};

export const SCHEDULING_AVAILABILITY_UNAVAILABLE =
  'Booking availability could not be checked. Please try again.';

export interface SchedulingAvailability {
  busy: ReadonlyArray<AvailabilityRawCalendarEvent>;
  closed_dates: readonly string[];
  /** Kept by host so a slot cannot be stitched from pieces of two calendars. */
  teamBusy?: readonly (readonly AvailabilityRawCalendarEvent[])[];
}

export const overlapsSchedulingSlot = (events: readonly AvailabilityRawCalendarEvent[],
  slot: { start_at: number; end_at: number }): boolean =>
  events.some(event => event.start_at < slot.end_at && event.end_at > slot.start_at);

export const teamCanTakeSlot = (availability: SchedulingAvailability, slot: { start_at: number; end_at: number }): boolean =>
  availability.teamBusy === undefined || availability.teamBusy.some(busy => !overlapsSchedulingSlot(busy, slot));

export const readSchedulingAvailability = (
  getReader: () => SchedulingCalendarEventsReader,
  config: SchedulingLinkConfig,
  bounds: Omit<SchedulingBookingWindow, 'endpoint_id'> & { endpoint_id: string | null; exclude_offer_id?: string },
  holds?: BookingWaitlistBusyReader,
): SchedulingAvailability | null => {
  const reader = getReader();
  const assigned = bounds.exclude_booking_id ? reader.assignedHost?.(bounds.exclude_booking_id) : null;
  const hosts = assigned ? [assigned] : config.team?.hosts;
  const endpointId = !hosts && config.one_booking_at_a_time === true ? bounds.endpoint_id : null;
  const held = holds?.(config, bounds) ?? [];
  if (!hosts && endpointId === null && config.check_local_calendar !== true && config.outlook_calendar === undefined
    && config.closure_calendar_id === undefined) return { busy: held, closed_dates: [] };
  const closedDates = config.closure_calendar_id === undefined ? []
    : reader.readClosureCalendar?.(config.closure_calendar_id)?.closed_dates;
  if (!closedDates) return null;
  const window = { window_start: bounds.window_start, window_end: bounds.window_end, timezone: config.available_window_definition.tz };
  const local = config.check_local_calendar === true ? reader.list(window) : [];
  if (local === null) return null;
  const outlook = !hosts && config.outlook_calendar ? reader.listOutlook?.(config.outlook_calendar, window) : [];
  if (!outlook) return null;
  const bookings = hosts && bounds.endpoint_id !== null
    ? reader.listUnassignedLinkBookings?.({ ...bounds, endpoint_id: bounds.endpoint_id })
    : endpointId === null ? [] : reader.listLinkBookings?.({ ...bounds, endpoint_id: endpointId });
  if (!bookings) return null;
  const availability: SchedulingAvailability = { busy: [...local, ...outlook, ...bookings, ...held], closed_dates: closedDates };
  if (!hosts) return availability;
  const teamBusy = hosts.flatMap(host => {
    const calendar = reader.listOutlook?.(host.calendar, window);
    const reservations = reader.listHostBookings?.(host, bounds);
    return calendar && reservations ? [[...calendar, ...reservations]] : [];
  });
  return teamBusy.length ? { ...availability, teamBusy } : null;
};
