import {
  calendarBusySourceKey, type CalendarBusyShareInterval, type CalendarBusySource, type CalendarBusySourceOption,
} from '@recued/contracts';
import type { CollectionInstanceStore } from '../instance-store.js';
import {
  createOutlookBookingCalendarReader, readBusyIntervals, type CalendarAvailabilityCollection,
} from './booking-availability.js';
import { DEFAULT_LOCAL_CALENDAR_SLUG } from './local-provider.js';

const MAX_ROWS_PER_SOURCE = 3_000;

export interface CalendarBusyShareReader {
  options(): CalendarBusySourceOption[];
  read(source: CalendarBusySource, window: CalendarBusyShareInterval, timezone: string): readonly CalendarBusyShareInterval[] | null;
}

export const createCalendarBusyShareReader = (
  instances: CollectionInstanceStore,
  getCollection: (slug: string) => CalendarAvailabilityCollection | undefined,
  now: () => number,
): CalendarBusyShareReader => {
  const getLocal = () => {
    const calendar = getCollection(DEFAULT_LOCAL_CALENDAR_SLUG);
    return calendar?.provider.kind === 'local' && !calendar.stopped ? calendar : undefined;
  };
  const outlook = createOutlookBookingCalendarReader(instances, getCollection, now);
  return {
    options() {
      const sources = new Map<string, CalendarBusySourceOption>();
      sources.set('local', { source: { kind: 'local' }, label: 'Recued calendar', available: getLocal() !== undefined });
      for (const { slug, incarnation, calendar_id, name, available } of outlook.outlookCalendars()) {
        const source = { kind: 'outlook' as const, slug, incarnation, calendar_id };
        sources.set(calendarBusySourceKey(source), { source, label: name + ' · Outlook (' + slug + ')', available });
      }
      return [...sources.values()];
    },
    read(source, { start_at, end_at }, timezone) {
      const window = { window_start: start_at, window_end: end_at, timezone };
      if (source.kind === 'outlook') return outlook.listOutlookComplete(source, window, MAX_ROWS_PER_SOURCE);
      const local = getLocal();
      if (!local) return null;
      try {
        return readBusyIntervals(window, query => local.table.listBusy(query), MAX_ROWS_PER_SOURCE);
      } catch {
        return null;
      }
    },
  };
};
