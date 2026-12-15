import { DAY_MS, localDayAsDateOnly, type WorkingDayCalendarBookingImpact } from '@recued/contracts';
import { parseSchedulingLinkConfig } from './ports/reception/transformations/scheduling-link.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

export const bookingOverlapsClosedDates = (
  dates: readonly string[], slot: { start_at: number; end_at: number }, zone: string,
): boolean => {
  if (dates.length === 0) return false;
  const first = localDayAsDateOnly(slot.start_at, zone);
  const last = localDayAsDateOnly(slot.end_at - 1, zone);
  return dates.some(date => {
    const day = Date.parse(date);
    return day >= first && day <= last;
  });
};

export const createReceptionClosureReview = (
  endpoints: Pick<PublicEndpointRegistryStore, 'list'>,
  bookings: Pick<WorkEntityStore, 'listReceptionConfirmedBookings'>,
) => (id: string, newlyClosed: readonly string[], now: number): WorkingDayCalendarBookingImpact => {
  const links = endpoints.list({ kind: 'scheduling_link' }).flatMap(row => {
    const config = parseSchedulingLinkConfig(row.metadata);
    if (config?.closure_calendar_id !== id) return [];
    return [{ endpoint_id: row.endpoint_id, name: config.display_name, time_zone: config.available_window_definition.tz }];
  }).sort((a, b) => a.endpoint_id.localeCompare(b.endpoint_id));
  const first = newlyClosed[0], last = newlyClosed.at(-1);
  const appointments: WorkingDayCalendarBookingImpact['appointments'] = [];
  if (first !== undefined && last !== undefined) {
    // The dates are floating local days. Pad the indexed time query for all
    // link zones, then match against each slot's actual local dates.
    const window_start = Math.max(now, Date.parse(first) - DAY_MS);
    const window_end = Date.parse(last) + 2 * DAY_MS;
    if (window_start < window_end) {
      for (const { endpoint_id, time_zone } of links) {
        for (const slot of bookings.listReceptionConfirmedBookings({ endpoint_id, window_start, window_end })) {
          if (bookingOverlapsClosedDates(newlyClosed, slot, time_zone)) appointments.push({ ...slot, endpoint_id });
        }
      }
    }
  }
  appointments.sort((a, b) => a.start_at - b.start_at || a.booking_id.localeCompare(b.booking_id));
  return { links, appointments };
};
