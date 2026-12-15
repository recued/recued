import { collectionSourceFreshnessOf, type CalendarTaskIdentity, type LinkedCalendarEvent, type LinkedCalendarPage } from '@recued/contracts';
import type { CalendarEventCreationStore } from '../../storage/calendar-event-creations.js';
import type { CalendarDispatcherDeps } from './calendar-dispatcher.js';

/** Read current event times from the mirror. The link contains identity only. */
export const readTaskCalendarBlocks = (
  deps: Pick<CalendarDispatcherDeps, 'instances' | 'getCollection' | 'now'>,
  store: CalendarEventCreationStore, task: CalendarTaskIdentity, limit: number, offset: number,
): LinkedCalendarPage => {
  const now = (deps.now ?? Date.now)();
  const items: LinkedCalendarEvent[] = [], unavailable = new Set<string>();
  const stale = new Map<string, boolean>();
  for (const link of store.listTaskBlocks(task)) {
    const { slug } = link;
    const instance = deps.instances.get('calendar', slug);
    if (!instance || deps.instances.getIncarnation?.('calendar', slug) !== link.incarnation) continue;
    const calendar = deps.getCollection(slug);
    if (!calendar || calendar.stopped) { unavailable.add(slug); continue; }
    try {
      const row = calendar.table.get(link.source_id);
      if (!row || row.record_id !== link.record_id || row.received_at !== link.received_at) continue;
      const event = row.event;
      if (event.calendar_id !== link.calendar_id || event.status === 'cancelled' || event.is_all_day
        || event.recurrence_rule || event.recurring_event_id || event.end_at <= now) continue;
      if (!stale.has(slug)) {
        stale.set(slug, instance.adapter_type !== 'local' && (instance.auth_state !== 'healthy' || !instance.backfill_complete
          || collectionSourceFreshnessOf(() => calendar.health(), now).stale));
      }
      items.push({ ...link, title: event.summary.trim().slice(0, 1024) || 'Untitled event',
        calendar_name: event.calendar_name || slug, start_at: event.start_at, end_at: event.end_at,
        timezone: event.timezone, is_all_day: false, status: event.status, updated_at: row.modified_at, stale: stale.get(slug) === true });
    } catch { unavailable.add(slug); }
  }
  items.sort((a, b) => a.start_at - b.start_at || a.slug.localeCompare(b.slug) || a.record_id.localeCompare(b.record_id));
  return { items: items.slice(offset, offset + limit), offset, more: items.length > offset + limit, unavailable_sources: [...unavailable].sort() };
};
