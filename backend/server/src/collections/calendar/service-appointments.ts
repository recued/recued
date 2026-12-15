import {
  assetDateAt, calendarDayMs, collectionSourceFreshnessOf,
  type YoursServiceAppointment, type YoursServiceAppointmentChoices, type YoursServiceAppointmentEvent, type YoursServiceAppointmentRef,
} from '@recued/contracts';
import type { CalendarRowSnapshot } from './calendar-table.js';
import type { CalendarStack } from './compose.js';

const RESULT_LIMIT = 20;
const SOURCE_LIMIT = 60;
const validIdentity = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit && value.trim() !== '' && !/[\u0000-\u001f\u007f]/u.test(value);

export const readServiceAppointmentRef = (value: unknown): YoursServiceAppointmentRef | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { slug, incarnation, calendar_id, source_id, record_id, received_at } = value as Record<string, unknown>;
  if (!validIdentity(slug, 256) || !validIdentity(incarnation, 256) || !validIdentity(calendar_id, 4096)
    || !validIdentity(source_id, 4096) || !validIdentity(record_id, 4096)
    || typeof received_at !== 'number' || !Number.isSafeInteger(received_at) || received_at < 0) return;
  return { slug, incarnation, calendar_id, source_id, record_id, received_at };
};

const appointmentEvent = (slug: string, incarnation: string, local: boolean, row: CalendarRowSnapshot,
  timeZone: string): YoursServiceAppointmentEvent | undefined => {
  const event = row.event;
  if (event.status === 'cancelled' || event.recurrence_rule || event.recurring_event_id
    || ![event.start_at, event.end_at].every(at => Number.isSafeInteger(at) && Number.isFinite(new Date(at).getTime()))
    || event.end_at <= event.start_at) return;
  const ref = readServiceAppointmentRef({ slug, incarnation, calendar_id: event.calendar_id,
    source_id: row.source_id, record_id: row.record_id, received_at: row.received_at });
  if (!ref) return;
  const name = event.calendar_name?.trim() || (local ? 'Recued calendar' : slug);
  const calendar_name = local || name === slug ? name : `${name} · ${slug}`;
  return { ref, title: event.summary.trim().slice(0, 256) || 'Untitled event',
    calendar_name: calendar_name.slice(0, 256),
    start_at: event.start_at, is_all_day: event.is_all_day, ...(event.status === 'tentative' ? { tentative: true } : {}),
    lending_dates: {
      from_on: assetDateAt(event.start_at, event.is_all_day ? 'UTC' : timeZone),
      through_on: assetDateAt(event.end_at - 1, event.is_all_day ? 'UTC' : timeZone),
    },
  };
};

/** Reads the same saved event as Calendar. Linking and reading never write to the calendar. */
export const createServiceAppointmentCalendar = (
  stack: Pick<CalendarStack, 'instances' | 'listLive'>, timeZone: () => string, now = Date.now,
) => ({
  choices(query: string): YoursServiceAppointmentChoices {
    const at = now(), zone = timeZone(), today = calendarDayMs(assetDateAt(at, zone))!;
    const events: YoursServiceAppointmentEvent[] = [];
    const unavailable: string[] = [];
    let more = false;
    const collections = new Map(stack.listLive().map(collection => [collection.slug, collection]));
    for (const instance of stack.instances.list('calendar')) {
      const collection = collections.get(instance.slug);
      const incarnation = stack.instances.getIncarnation?.('calendar', instance.slug);
      if (!collection || collection.stopped || !incarnation || collection.provider.kind !== instance.adapter_type
        || instance.auth_state !== 'healthy') { unavailable.push(instance.slug); continue; }
      try {
        const rows = query
          ? collection.table.search({ query, limit: SOURCE_LIMIT + 1 }).map(match => collection.table.get(match.source_id))
          : collection.table.listSnapshots({ end_after: Math.min(at, today), order_by: 'start_at', limit: SOURCE_LIMIT + 1 });
        for (const row of rows.slice(0, SOURCE_LIMIT)) {
          if (!row || (!query && row.event.end_at <= (row.event.is_all_day ? today : at))) continue;
          const event = appointmentEvent(instance.slug, incarnation, instance.adapter_type === 'local', row, zone);
          if (event) events.push(event);
        }
        if (rows.length > SOURCE_LIMIT) more = true;
      } catch { unavailable.push(instance.slug); }
    }
    events.sort((a, b) => a.start_at - b.start_at || a.title.localeCompare(b.title));
    return { events: events.slice(0, RESULT_LIMIT), ...(more || events.length > RESULT_LIMIT ? { more: true } : {}),
      ...(unavailable.length ? { unavailable_sources: unavailable } : {}) };
  },
  read(ref: YoursServiceAppointmentRef): YoursServiceAppointment {
    try {
      const instance = stack.instances.get('calendar', ref.slug);
      if (!instance || stack.instances.getIncarnation?.('calendar', ref.slug) !== ref.incarnation) return { state: 'missing' };
      const collection = stack.listLive().find(candidate => candidate.slug === ref.slug);
      if (!collection || collection.stopped || instance.auth_state !== 'healthy' || collection.provider.kind !== instance.adapter_type) {
        return { state: 'unavailable' };
      }
      const local = instance.adapter_type === 'local';
      const row = collection.table.get(ref.source_id);
      const stale = !local && (!instance.backfill_complete || collectionSourceFreshnessOf(collection.health, now()).stale);
      if (!row) return { state: stale ? 'unavailable' : 'missing' };
      if (row.record_id !== ref.record_id || row.received_at !== ref.received_at || row.event.calendar_id !== ref.calendar_id) {
        return { state: 'missing' };
      }
      if (row.event.status === 'cancelled') return { state: 'cancelled' };
      const event = appointmentEvent(ref.slug, ref.incarnation, local, row, timeZone());
      return event ? { state: 'booked', event, ...(stale ? { stale: true } : {}) } : { state: 'unavailable' };
    } catch {
      return { state: 'unavailable' };
    }
  },
});
