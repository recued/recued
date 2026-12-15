import {
  DAY_MS, eventSpanIn, type AvailabilityRawCalendarEvent, type CanonicalEvent,
  type OutlookBookingCalendarOption, type OutlookBookingCalendarRef,
} from '@recued/contracts';
import type { SchedulingCalendarEventsReader } from '../../ports/reception/scheduling-calendar-reader.js';
import type { CollectionInstanceStore } from '../instance-store.js';
import type { CalendarCollection } from './calendar-collection.js';
import { CALENDAR_MAX_LIST_LIMIT, type CalendarListQuery } from './calendar-table.js';

type Window = Parameters<SchedulingCalendarEventsReader['list']>[0];
type CalendarBusyRow = Pick<CanonicalEvent, 'start_at' | 'end_at' | 'is_all_day' | 'status' | 'availability'>;

export const readBusyIntervals = (
  { window_start, window_end, timezone }: Window,
  list: (query: CalendarListQuery) => readonly CalendarBusyRow[],
  maxRows = Infinity,
): AvailabilityRawCalendarEvent[] => {
  const intervals: AvailabilityRawCalendarEvent[] = [];
  let rowsRead = 0;
  for (const is_all_day of [false, true]) {
    // All-day rows store floating dates as UTC midnights. Read a padded
    // range before projecting the dates onto the scheduling link's clock.
    const padding = is_all_day ? 2 * DAY_MS : 0;
    for (let offset = 0; ; offset += CALENDAR_MAX_LIST_LIMIT) {
      const rows = list({
        is_all_day, end_after: window_start - padding, start_until: window_end + padding,
        limit: CALENDAR_MAX_LIST_LIMIT, offset,
      });
      rowsRead += rows.length;
      if (rowsRead > maxRows) throw new Error('Calendar availability read exceeded its limit.');
      for (const row of rows) {
        if (row.status === 'cancelled' || row.availability === 'free') continue;
        const { start, end } = eventSpanIn(row, timezone);
        if (start < end && start < window_end && end > window_start) intervals.push({ start_at: start, end_at: end });
      }
      if (rows.length < CALENDAR_MAX_LIST_LIMIT) break;
    }
  }
  return intervals;
};

export const createLocalBookingCalendarReader = (
  getLocalCalendar: () => Pick<CalendarCollection, 'provider' | 'table'> | undefined,
): SchedulingCalendarEventsReader => ({
  list(window) {
    try {
      const calendar = getLocalCalendar();
      return calendar?.provider.kind === 'local' ? readBusyIntervals(window, query => calendar.table.list(query)) : null;
    } catch {
      return null;
    }
  },
});

export type CalendarAvailabilityCollection = Pick<CalendarCollection, 'table' | 'stopped'> & {
  provider: Pick<CalendarCollection['provider'], 'kind' | 'bookingAvailability'>;
};

export const createOutlookBookingCalendarReader = (
  instances: CollectionInstanceStore,
  getCollection: (slug: string) => CalendarAvailabilityCollection | undefined,
  now = Date.now,
) => {
  const allowsCalendar = (config: Record<string, unknown>, id: string): boolean => {
    const selected = Array.isArray(config.calendar_filter) ? config.calendar_filter.filter(value => typeof value === 'string') : [];
    return selected.length === 0 || selected.includes(id);
  };
  const lookup = ({ slug, incarnation, calendar_id }: OutlookBookingCalendarRef) => {
    const instance = instances.get('calendar', slug);
    if (instance?.adapter_type !== 'graph' || instances.getIncarnation?.('calendar', slug) !== incarnation
      || !allowsCalendar(instance.config, calendar_id)) return null;
    const calendar = getCollection(slug);
    return calendar?.provider.kind === 'graph' ? { instance, calendar } : null;
  };

  const readOutlook = (ref: OutlookBookingCalendarRef, window: Window, complete: boolean, maxRows?: number) => {
    try {
      const found = lookup(ref);
      if (!found || found.calendar.stopped || found.instance.auth_state !== 'healthy') return null;
      const { calendar } = found;
      const synced = calendar.provider.bookingAvailability?.().find(item => item.calendar_id === ref.calendar_id)?.synced;
      if (!synced || now() >= synced.stale_at) return null;
      const start = Math.max(window.window_start, synced.start);
      const end = Math.min(window.window_end, synced.end);
      if (end <= start || (complete && (start !== window.window_start || end !== window.window_end))) return null;
      const intervals = readBusyIntervals({ window_start: start, window_end: end, timezone: window.timezone }, query => {
        const selected = { ...query, calendar_id: ref.calendar_id };
        return complete ? calendar.table.listBusy(selected) : calendar.table.listSnapshots(selected).map(row => row.event);
      }, maxRows);
      // Exclude the uncovered part of a longer booking horizon. This also
      // refuses a confirmation whose selected slot straddles that boundary.
      if (window.window_start < start) intervals.push({ start_at: window.window_start, end_at: start });
      if (end < window.window_end) intervals.push({ start_at: end, end_at: window.window_end });
      return intervals;
    } catch {
      return null;
    }
  };

  return {
    outlookCalendars(): OutlookBookingCalendarOption[] {
      return instances.list('calendar').flatMap(instance => {
        if (instance.adapter_type !== 'graph') return [];
        const slug = instance.slug;
        const incarnation = instances.getIncarnation?.('calendar', slug);
        const calendar = getCollection(slug);
        if (!incarnation || calendar?.provider.kind !== 'graph') return [];
        return (calendar.provider.bookingAvailability?.() ?? []).filter(item => allowsCalendar(instance.config, item.calendar_id)).map(item => ({
          slug, incarnation, calendar_id: item.calendar_id, name: item.name,
          available: !calendar.stopped && instance.auth_state === 'healthy'
            && item.synced !== undefined && item.synced.stale_at > now(),
        }));
      });
    },
    listOutlook: (ref: OutlookBookingCalendarRef, window: Window) => readOutlook(ref, window, false),
    listOutlookComplete: (ref: OutlookBookingCalendarRef, window: Window, maxRows: number) => readOutlook(ref, window, true, maxRows),
  };
};
