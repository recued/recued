import type { SessionSignupEvent, SessionSignupEventRef, SessionSignupEvents } from '@recued/contracts';
import type { CollectionInstanceStore } from '../instance-store.js';
import type { CalendarCollection } from './calendar-collection.js';
import type { CalendarRowSnapshot } from './calendar-table.js';
import { DEFAULT_LOCAL_CALENDAR_SLUG } from './local-provider.js';

export interface SessionSignupCalendarSource {
  list(input: { slug?: string; offset: number; after: number }): SessionSignupEvents;
  read(ref: SessionSignupEventRef): SessionSignupEvent | null;
}

const PAGE_SIZE = 50;

const selectableEvent = (slug: string, incarnation: string, row: CalendarRowSnapshot): SessionSignupEvent | null => {
  const event = row.event;
  if (event.is_all_day || event.marked_private || event.status !== 'confirmed'
    || event.recurrence_rule || event.recurring_event_id || event.end_at <= event.start_at
    || ![event.start_at, event.end_at].every(at => Number.isFinite(new Date(at).getTime()))) return null;
  let timezone: string;
  try {
    timezone = new Intl.DateTimeFormat('en', { timeZone: event.timezone }).resolvedOptions().timeZone;
  } catch { return null; }
  if (!event.timezone) return null;
  return {
    slug, incarnation, source_id: row.source_id, record_id: row.record_id, version: row.resource_version,
    title: event.summary.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160) || 'Untitled session',
    start_at: event.start_at, end_at: event.end_at, timezone,
  };
};

export const createSessionSignupCalendarSource = (
  instances: Pick<CollectionInstanceStore, 'get' | 'list' | 'getIncarnation'>,
  getCollection: (slug: string) => CalendarCollection | undefined,
): SessionSignupCalendarSource => {
  const live = (slug: string) => {
    const instance = instances.get('calendar', slug);
    const collection = getCollection(slug);
    const incarnation = instances.getIncarnation?.('calendar', slug);
    if (!collection || collection.stopped || instance?.auth_state !== 'healthy' || !incarnation) return null;
    return { collection, incarnation };
  };
  return {
    list({ slug, offset, after }) {
      const calendars = instances.list('calendar').filter(row => live(row.slug) !== null).map(row => ({
        slug: row.slug, name: row.slug === DEFAULT_LOCAL_CALENDAR_SLUG ? 'Recued calendar' : row.slug,
      }));
      const selected = slug ?? calendars.find(row => row.slug === DEFAULT_LOCAL_CALENDAR_SLUG)?.slug ?? calendars[0]?.slug;
      const source = selected ? live(selected) : null;
      if (!source || !selected) return { calendars, calendar: null, events: [], next_offset: null };
      const rows = source.collection.table.list({ start_since: after + 1, is_all_day: false, status: 'confirmed',
        order_by: 'start_at', direction: 'asc', offset, limit: PAGE_SIZE + 1 });
      const events = rows.slice(0, PAGE_SIZE).flatMap(row => {
        const saved = source.collection.table.get(row.source_id);
        const choice = saved && selectableEvent(selected, source.incarnation, saved);
        return choice ? [choice] : [];
      });
      return { calendars, calendar: selected, events, next_offset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
    },
    read(ref) {
      const source = live(ref.slug);
      if (!source || source.incarnation !== ref.incarnation) return null;
      const row = source.collection.table.get(ref.source_id);
      return row && row.record_id === ref.record_id ? selectableEvent(ref.slug, source.incarnation, row) : null;
    },
  };
};
