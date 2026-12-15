import {
  RpcError,
  readReminderEventReference,
  type CanonicalEvent,
  type Reminder,
  type ReminderEventIssue,
  type ReminderEventReference,
} from '@recued/contracts';
import type { CalendarCollection } from '../collections/calendar/calendar-collection.js';
import type { CalendarStack } from '../collections/calendar/compose.js';
import { callCalendarAdapter } from '../collections/calendar/errors.js';
import type { ReminderStore } from '../storage/reminder-store.js';

type EventTiming = { startAt: number; endAt?: number; title?: string } | { issue: Exclude<ReminderEventIssue, 'event_started'> };

export interface CalendarReminderReader {
  saved(ref: ReminderEventReference): EventTiming;
  verify(ref: ReminderEventReference, active?: () => boolean): Promise<EventTiming>;
}

const timing = (event: CanonicalEvent, includeEnd = false): EventTiming => {
  if (event.status === 'cancelled') return { issue: 'event_cancelled' };
  if (event.is_all_day || event.recurring_event_id || event.recurrence_rule) return { issue: 'event_changed' };
  if (!Number.isSafeInteger(event.start_at) || !Number.isFinite(new Date(event.start_at).getTime())) return { issue: 'unconfirmed' };
  if (!includeEnd) return { startAt: event.start_at };
  const endAt = Number.isSafeInteger(event.end_at) && event.end_at >= event.start_at
    && Number.isFinite(new Date(event.end_at).getTime()) ? event.end_at : undefined;
  return { startAt: event.start_at, ...(endAt !== undefined ? { endAt } : {}),
    ...(event.summary ? { title: event.summary.slice(0, 1024) } : {}) };
};

export const calendarFollowUpPromptReference = (
  slug: string, collection: CalendarCollection, event: CanonicalEvent, recordId: string, incarnation: string | null,
): ReminderEventReference | undefined =>
  (collection.provider.kind === 'local' || collection.provider.readEventForEdit)
    && !event.is_all_day && !event.recurring_event_id && !event.recurrence_rule
    && Number.isSafeInteger(event.end_at) && Number.isFinite(new Date(event.end_at).getTime())
    ? readReminderEventReference({ slug, source_id: event.source_id, record_id: recordId, calendar_id: event.calendar_id, incarnation })
    : undefined;

export const reminderEventReference = (
  slug: string, collection: CalendarCollection, event: CanonicalEvent, recordId: string, incarnation: string | null,
): ReminderEventReference | undefined =>
  !collection.stopped && (collection.provider.kind === 'local' || collection.provider.readEventForEdit)
    && 'startAt' in timing(event)
    ? readReminderEventReference({ slug, source_id: event.source_id, record_id: recordId, calendar_id: event.calendar_id, incarnation })
    : undefined;

export const createCalendarReminderReader = (stack: Pick<CalendarStack, 'instances' | 'listLive'>,
  options: { includeEnd?: boolean } = {}): CalendarReminderReader => {
  const locate = (ref: ReminderEventReference) => {
    try {
      const instance = stack.instances.get('calendar', ref.slug);
      if (instance?.auth_state !== 'healthy' || stack.instances.getIncarnation?.('calendar', ref.slug) !== ref.incarnation) return null;
      const collection = stack.listLive().find(candidate => candidate.slug === ref.slug);
      if (!collection || collection.stopped || collection.provider.kind !== instance.adapter_type
        || collection.provider.kind !== 'local' && !collection.provider.readEventForEdit) return null;
      const row = collection.table.get(ref.source_id);
      if (row && (row.record_id !== ref.record_id || row.event.calendar_id !== ref.calendar_id)) return null;
      return { collection, row };
    } catch {
      return null;
    }
  };

  return {
    saved(ref) {
      const found = locate(ref);
      if (found?.row) return timing(found.row.event, options.includeEnd);
      return { issue: found?.collection.provider.kind === 'local' ? 'event_cancelled' : 'unconfirmed' };
    },
    async verify(ref, active = () => true) {
      if (!active()) return { issue: 'unconfirmed' };
      const found = locate(ref);
      if (!found) return { issue: 'unconfirmed' };
      const { collection, row } = found;
      if (collection.provider.kind === 'local') return row ? timing(row.event, options.includeEnd) : { issue: 'event_cancelled' };
      if (!collection.provider.readEventForEdit) return { issue: 'unconfirmed' };

      const sameSource = () => active() && locate(ref)?.collection === collection;
      const version = row?.resource_version ?? null;
      const sameVersion = () => {
        const latest = active() ? locate(ref) : null;
        return latest?.collection === collection && (latest.row?.resource_version ?? null) === version;
      };
      try {
        const { payload } = await callCalendarAdapter(ref.slug, 'read-event',
          () => collection.provider.readEventForEdit!(ref.calendar_id, ref.source_id));
        if (!sameVersion() || payload.event.source_id !== ref.source_id || payload.event.calendar_id !== ref.calendar_id) {
          return { issue: 'unconfirmed' };
        }
        const confirmed = timing(payload.event, options.includeEnd);
        // Update the saved clock when the calendar is ahead of sync. The version
        // guard prevents this read from overwriting a concurrent event change.
        if ('startAt' in confirmed && (row?.event.start_at !== confirmed.startAt
          || confirmed.endAt !== undefined && row?.event.end_at !== confirmed.endAt)) {
          await collection.applyVerifiedUpsert(payload, version, sameSource);
          const after = active() ? locate(ref) : null;
          return after?.collection === collection && after.row ? timing(after.row.event, options.includeEnd) : { issue: 'unconfirmed' };
        }
        return confirmed;
      } catch (error) {
        if (sameVersion() && error instanceof RpcError && error.code === 'not_found'
          && error.message.startsWith('CALENDAR_EVENT_NOT_FOUND')) return { issue: 'event_cancelled' };
        return { issue: 'unconfirmed' };
      }
    },
  };
};

export const reminderTimeBeforeEvent = (startAt: number, leadMinutes: number): number => startAt - leadMinutes * 60_000;

export const refreshCalendarReminder = (
  store: Pick<ReminderStore, 'updateEvent'>, reader: CalendarReminderReader, row: Reminder, now: number,
): Reminder | null => {
  if (!row.event_anchor || row.state !== 'pending') return row;
  const saved = reader.saved(row.event_anchor);
  const lead_minutes = row.event_anchor.lead_minutes;
  const at = 'issue' in saved ? row.at : reminderTimeBeforeEvent(saved.startAt, lead_minutes);
  const issue = 'issue' in saved ? saved.issue : row.event_issue === 'unconfirmed' && at <= now ? row.event_issue : undefined;
  if (at === row.at && issue === row.event_issue) return row;
  return store.updateEvent(row, { at, lead_minutes, ...(issue ? { issue } : {}) }, now);
};

export const checkCalendarReminderBeforeDelivery = async (
  store: Pick<ReminderStore, 'updateEvent'>, reader: CalendarReminderReader, row: Reminder,
  now: () => number, active: () => boolean,
): Promise<Reminder | null> => {
  if (!row.event_anchor) return row;
  const confirmed = await reader.verify(row.event_anchor, active);
  if (!active()) return null;
  const at = now();
  const lead_minutes = row.event_anchor.lead_minutes;
  if ('issue' in confirmed) {
    store.updateEvent(row, { at: row.at, lead_minutes, issue: confirmed.issue, checked: true }, at);
    return null;
  }
  const due = reminderTimeBeforeEvent(confirmed.startAt, lead_minutes);
  if (confirmed.startAt <= at) {
    store.updateEvent(row, { at: due, lead_minutes, issue: 'event_started' }, at);
    return null;
  }
  return store.updateEvent(row, { at: due, lead_minutes }, at);
};
