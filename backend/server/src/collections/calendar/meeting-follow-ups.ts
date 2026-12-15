import { createHash } from 'node:crypto';
import type { CalendarFollowUpMeeting, CalendarFollowUpRef } from '@recued/contracts';
import type { CalendarRowSnapshot } from './calendar-table.js';
import type { CalendarStack } from './compose.js';

export interface StoredCalendarFollowUp {
  event: CalendarFollowUpRef;
  meeting: CalendarFollowUpMeeting;
}

const identity = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit && value.trim().length > 0 && !/[\u0000-\u001f\u007f]/u.test(value);

export const readCalendarFollowUpRef = (value: unknown): CalendarFollowUpRef | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const row = value as Record<string, unknown>;
  const { slug, source_id, record_id, incarnation, received_at, series_key } = row;
  if (!identity(slug, 256) || !identity(source_id, 4096) || !identity(record_id, 4096) || !identity(incarnation, 256)
    || typeof received_at !== 'number' || !Number.isSafeInteger(received_at) || received_at < 0
    || typeof series_key !== 'string' || !/^[0-9a-f]{64}$/u.test(series_key)) return;
  return { slug, source_id, record_id, incarnation, received_at, series_key };
};

export const storedCalendarFollowUp = (
  slug: string, row: CalendarRowSnapshot, incarnation: string | null,
): StoredCalendarFollowUp | undefined => {
  const { event } = row;
  const seriesId = event.recurring_event_id;
  if (!incarnation || !event.calendar_id || !seriesId?.trim() || seriesId === event.source_id || event.status === 'cancelled'
    || !Number.isSafeInteger(event.start_at) || !Number.isFinite(new Date(event.start_at).getTime())) return;
  // A provider may reuse event IDs across calendars, and a slug can be enrolled again.
  const series_key = createHash('sha256').update(JSON.stringify([slug, incarnation, event.calendar_id, seriesId])).digest('hex');
  const ref = readCalendarFollowUpRef({
    slug, source_id: row.source_id, record_id: row.record_id, received_at: row.received_at, incarnation, series_key,
  });
  if (ref) return { event: ref, meeting: {
    title: Array.from(event.summary.trim() || 'Untitled event').slice(0, 256).join(''),
    start_at: event.start_at, timezone: event.timezone, is_all_day: event.is_all_day,
  } };
};

/** Resolve from the current saved calendar. The supplied series key is only an expectation. */
export const readCalendarFollowUp = (
  stack: Pick<CalendarStack, 'instances' | 'listLive'>, ref: CalendarFollowUpRef,
): StoredCalendarFollowUp | undefined => {
  const instance = stack.instances.get('calendar', ref.slug);
  const incarnation = stack.instances.getIncarnation?.('calendar', ref.slug) ?? null;
  if (!instance || incarnation !== ref.incarnation) return;
  const collection = stack.listLive().find(candidate => candidate.slug === ref.slug);
  if (!collection || collection.stopped || collection.provider.kind !== instance.adapter_type) return;
  const row = collection.table.get(ref.source_id);
  if (!row || row.record_id !== ref.record_id || row.received_at !== ref.received_at) return;
  const current = storedCalendarFollowUp(ref.slug, row, incarnation);
  if (current?.event.series_key === ref.series_key) return current;
};
