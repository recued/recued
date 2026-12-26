import { createHash, randomUUID } from 'node:crypto';
import {
  calendarAlertReminders, calendarEventAlerts, calendarWallClockValue, DAY_MS, eventSpanIn, isCalendarEventAlertMinutes, localCalendarSeries,
  localCalendarWeeklySpansForWeeks, LOCAL_CALENDAR_WEEKLY_LIMIT, PURSUIT_DAYS, RpcError,
  type CalendarCollectionCaps, type CalendarEventCreateRequest, type CalendarEventRef, type CalendarEventSnapshot,
  type CalendarLocalSeriesChangeRequest, type CalendarLocalSeriesDate, type CanonicalEvent, type LocalCalendarSeries, type PursuitDay,
} from '@recued/contracts';
import { commitLocalTransaction } from '../../local-transaction.js';
import { resourceReviewHash } from '../../resource-review.js';
import type { CalendarEventCreationStore } from '../../storage/calendar-event-creations.js';
import type { CalendarCollection } from './calendar-collection.js';
import type { CalendarDispatcherDeps } from './calendar-dispatcher.js';
import type { CalendarRowSnapshot } from './calendar-table.js';
import type { CreateEventInput } from './provider.js';

const seriesIdentity = /^local-(?:weekly|dates)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
export const seriesUid = (id: string) => `${id}@local.recued`;
/** The series a file's repeating event becomes on one weekday, or on the dates it names by number (`weekday` null),
 *  named from the file's event ID, so importing the file again finds it. `copy` is 0, and one more for each time the
 *  event is imported again after its series ended. */
export const importedSeriesId = (uid: string, weekday: number | null, copy: number): string => {
  const hex = createHash('sha256').update(JSON.stringify([uid, weekday, copy])).digest('hex');
  return `local-${weekday === null ? 'dates' : 'weekly'}-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};
/** The later dates of a series on one weekday can be moved together. "The 15th" would become one weekday's. */
const keepsWeekday = (series: string): boolean => /^local-weekly-/iu.test(series);
/** One date of a series as this calendar keeps it. Its number is its week, which rescheduling counts by. */
export const seriesDate = <T extends object>(series: string, week: number, event: T, now: number) => ({
  ...event, source_id: `${series}-${week + 1}`, ical_uid: seriesUid(series), recurring_event_id: series, created_at: now, updated_at: now,
});
const occurrenceNumber = (source: string): number => Number(source.slice(source.lastIndexOf('-') + 1));
const seriesOf = (event: CanonicalEvent): string | undefined => {
  const id = event.recurring_event_id;
  if (!id || !seriesIdentity.test(id) || event.ical_uid !== seriesUid(id) || !event.source_id.startsWith(id + '-')) return undefined;
  const number = event.source_id.slice(id.length + 1);
  return /^[1-9]\d*$/u.test(number) && Number(number) <= LOCAL_CALENDAR_WEEKLY_LIMIT ? id : undefined;
};

/** The series a repeating event is kept as; a repeat that cannot be kept is refused with its reason. */
export const localSeriesOf = (input: CalendarEventCreateRequest): LocalCalendarSeries[] => {
  try { return localCalendarSeries(input.repeat!, input); }
  catch (error) { throw new RpcError('invalid_args', error instanceof Error ? error.message : 'Check the repeat dates.', 400); }
};

/** Save a repeating event: a series for each of its weekdays, so one can later be moved or ended without the others, or one
 * for an event by date, all in one transaction. Returns the first series. */
export const saveLocalSeries = async (
  store: CalendarEventCreationStore, collection: CalendarCollection, input: CalendarEventCreateRequest,
  draft: CreateEventInput, hash: string, now: number, verifyBinding: () => void,
): Promise<string | undefined> => {
  if (!input.repeat || collection.provider.kind !== 'local' || !collection.prepareVerifiedUpsert || collection.stopped) {
    throw new RpcError('forbidden', 'This local calendar cannot save a repeating event.', 403);
  }
  const all = localSeriesOf(input);
  const idOf = (index: number, id: string) => `local-${all[index]!.weekday ? 'weekly' : 'dates'}-${id}`;
  const first = idOf(0, input.creation_id);
  const description_bytes = Buffer.byteLength(draft.description ?? '');
  const writes = await Promise.all(all.flatMap(({ dates }, index) => {
    const series = index === 0 ? first : idOf(index, randomUUID());
    return dates.map(({ week, ...span }) => collection.prepareVerifiedUpsert!({
      event: seriesDate(series, week, { ...draft, ...span }, now),
      description_bytes,
    }, null));
  }));
  const saved = store.saveLocalSeries({ id: input.creation_id, hash, source: first, now }, writes, () => {
    verifyBinding();
    if (collection.stopped) throw new RpcError('resource_changed', 'This local calendar stopped. Reopen the calendar before saving.', 409);
  });
  return saved ? first : undefined;
};

const mayChange = (deps: CalendarDispatcherDeps, slug: string, collection: CalendarCollection,
  capability: 'update_event' | 'delete_event' = 'delete_event'): boolean => {
  const instance = deps.instances.get('calendar', slug);
  return collection.provider.kind === 'local' && !collection.stopped && !!collection.prepareVerifiedUpsert
    && instance?.adapter_type === 'local' && instance.auth_state === 'healthy' && instance.config.native_write_enabled !== false
    && (instance.caps as CalendarCollectionCaps)[capability] === 'yes';
};
export const upcoming = (event: Pick<CanonicalEvent, 'start_at' | 'end_at' | 'is_all_day' | 'timezone'>, now: number): boolean => eventSpanIn(event, event.timezone).start > now;
const activeRows = (rows: CalendarRowSnapshot[]) => rows.filter(row => row.event.status !== 'cancelled');
const seriesRows = (collection: CalendarCollection, event: CanonicalEvent, series: string) => collection.table.listSnapshots({
  ical_uid: seriesUid(series), recurring_event_id: series, calendar_id: event.calendar_id,
  limit: LOCAL_CALENDAR_WEEKLY_LIMIT,
}).filter(row => seriesOf(row.event) === series)
  .sort((a, b) => occurrenceNumber(a.source_id) - occurrenceNumber(b.source_id));
const following = (rows: CalendarRowSnapshot[], source: string) =>
  rows.filter(row => occurrenceNumber(row.source_id) >= occurrenceNumber(source));
const precedingStart = (rows: CalendarRowSnapshot[], source: string): number | undefined =>
  rows.filter(row => row.event.status !== 'cancelled' && occurrenceNumber(row.source_id) < occurrenceNumber(source)).at(-1)
    ?.event.start_at;
const weekOffset = (source: string, anchor: string) => occurrenceNumber(source) - occurrenceNumber(anchor);
const revisionOf = (rows: CalendarRowSnapshot[]): string =>
  resourceReviewHash(rows.map(row => [row.source_id, row.resource_version]));
/** 2026-12-24 — this date of an event and every later one, on each of its weekdays: the dates of this series, and of the series saved
 *  with it under the same title. */
const eventFrom = (collection: CalendarCollection, { event }: CalendarRowSnapshot): CalendarRowSnapshot[] =>
  collection.table.listRepeatingSavedAt(event.created_at, event.start_at)
    .filter(row => seriesOf(row.event) !== undefined && row.event.calendar_id === event.calendar_id
      && (row.event.recurring_event_id === event.recurring_event_id || row.event.summary === event.summary));
/** The weekdays those dates are on, from Monday; none for an event that repeats by date. */
const weekdaysOf = (rows: CalendarRowSnapshot[]): PursuitDay[] => {
  if (rows.some(({ event }) => !keepsWeekday(event.recurring_event_id!))) return [];
  const on = new Set(rows.map(({ event }) => {
    const day = new Date(`${calendarWallClockValue(event.start_at, event.is_all_day ? 'UTC' : event.timezone).slice(0, 10)}T00:00:00Z`).getUTCDay();
    return PURSUIT_DAYS[(day + 6) % 7]!;
  }));
  return PURSUIT_DAYS.filter(day => on.has(day));
};

export const localWeeklySeriesReview = (
  deps: CalendarDispatcherDeps, slug: string, collection: CalendarCollection, row: CalendarRowSnapshot,
): CalendarEventSnapshot['local_weekly_series'] => {
  const series = seriesOf(row.event);
  const now = (deps.now ?? Date.now)();
  if (!series || row.event.status === 'cancelled' || !mayChange(deps, slug, collection)
    || !upcoming(row.event, now)) return undefined;
  const members = seriesRows(collection, row.event, series);
  const rows = activeRows(following(members, row.source_id)).filter(item => upcoming(item.event, now));
  const editable = mayChange(deps, slug, collection, 'update_event');
  const all = editable ? eventFrom(collection, row) : [];
  return {
    series_id: series, revision: revisionOf(rows), remaining_count: rows.length,
    ...(editable ? { alert: { count: all.length, days: weekdaysOf(all) } } : {}),
    ...(keepsWeekday(series) && editable ? {
      reschedule: {
        occurrences: rows.map(({ source_id }) => ({ source_id, week_offset: weekOffset(source_id, row.source_id) })),
        previous_start_at: precedingStart(members, row.source_id),
      },
    } : {}),
  };
};

const changed = (): never => { throw new RpcError('resource_changed', 'The event or series changed. Refresh the event and review the current dates.', 409); };
const validDate = (at: number): boolean => Number.isSafeInteger(at) && Number.isFinite(new Date(at).getTime());
const validReschedule = (dates: CalendarLocalSeriesDate[]): boolean =>
  Array.isArray(dates) && dates.length > 0 && dates.length <= LOCAL_CALENDAR_WEEKLY_LIMIT
  && dates.every(date => date && typeof date.source_id === 'string' && date.source_id.length <= 4096
    && validDate(date.start_at) && validDate(date.end_at) && date.end_at > date.start_at);

const validateDates = (series: CalendarRowSnapshot[], pending: CalendarRowSnapshot[], anchor: CanonicalEvent,
  dates: CalendarLocalSeriesDate[], now: number): void => {
  const { start_at, end_at } = dates[0]!;
  const previous = precedingStart(series, anchor.source_id);
  if (previous !== undefined && start_at <= previous) {
    throw new RpcError('invalid_args', 'Choose a date and time after the preceding occurrence.', 400);
  }
  if (end_at - start_at !== anchor.end_at - anchor.start_at
    || (anchor.is_all_day && (start_at % DAY_MS !== 0 || end_at % DAY_MS !== 0))) {
    throw new RpcError('invalid_args', 'Rescheduling must keep the selected occurrence’s duration.', 400);
  }
  let proposed: ReturnType<typeof localCalendarWeeklySpansForWeeks>;
  try {
    proposed = localCalendarWeeklySpansForWeeks({ ...anchor, start_at, end_at },
      pending.map(row => weekOffset(row.source_id, anchor.source_id)));
  } catch (error) {
    throw new RpcError('invalid_args', error instanceof Error ? error.message : 'Choose valid weekly dates.', 400);
  }
  if (!upcoming({ ...anchor, start_at, end_at }, now)) {
    throw new RpcError('invalid_args', 'Choose a future date and time for the first occurrence.', 400);
  }
  if (proposed.some((span, index) => span.start_at !== dates[index]!.start_at || span.end_at !== dates[index]!.end_at)) changed();
};

const namesDate = (input: CalendarLocalSeriesChangeRequest): boolean => !!input
  && typeof input.slug === 'string' && !!input.slug && input.slug.length <= 256
  && typeof input.source_id === 'string' && !!input.source_id && input.source_id.length <= 4096
  && typeof input.series_id === 'string' && seriesIdentity.test(input.series_id)
  && typeof input.expected_version === 'string' && !!input.expected_version && input.expected_version.length <= 256
  && typeof input.expected_incarnation === 'string' && !!input.expected_incarnation && input.expected_incarnation.length <= 256;

/** 2026-12-24 — the alert of one date, or of it and every later date of the event. Nothing else on those dates changes, so a date
 *  that changed meanwhile keeps that change; the one the owner chose is still the one they saw. */
const setAlert = async (
  deps: CalendarDispatcherDeps, input: Extract<CalendarLocalSeriesChangeRequest, { action: 'alert' }>,
): Promise<string[]> => {
  const { alert_minutes: minutes } = input;
  if (!namesDate(input) || minutes !== null && minutes !== 'usual' && !isCalendarEventAlertMinutes(minutes)
    || input.following !== undefined && input.following !== true) {
    throw new RpcError('invalid_args', 'Choose an alert from the start up to four weeks before.', 400);
  }
  const collection = deps.getCollection(input.slug);
  if (!collection?.prepareVerifiedUpsert || !mayChange(deps, input.slug, collection, 'update_event')) {
    throw new RpcError('forbidden', 'Changing a repeating event requires a writable Recued calendar.', 403);
  }
  const reminders = calendarAlertReminders(minutes), wanted = calendarEventAlerts({ reminders })?.join();
  const inspect = () => {
    if (deps.getCollection(input.slug) !== collection || !mayChange(deps, input.slug, collection, 'update_event')
      || deps.instances.getIncarnation?.('calendar', input.slug) !== input.expected_incarnation) return changed();
    const anchor = collection.table.get(input.source_id);
    if (!anchor || seriesOf(anchor.event) !== input.series_id || anchor.event.status === 'cancelled'
      || !upcoming(anchor.event, (deps.now ?? Date.now)())) return changed();
    const rows = input.following ? eventFrom(collection, anchor) : [anchor];
    const pending = rows.filter(row => calendarEventAlerts(row.event)?.join() !== wanted);
    // Already so, as after a lost answer: nothing to write.
    if (pending.length && anchor.resource_version !== input.expected_version) return changed();
    return { rows, pending };
  };
  const { rows, pending } = inspect();
  if (!pending.length) return rows.map(row => row.record_id);
  const now = (deps.now ?? Date.now)();
  const writes = await Promise.all(pending.map(row => collection.prepareVerifiedUpsert!({
    event: { ...row.event, reminders, updated_at: now },
    description_bytes: row.size_bytes,
  }, row.resource_version)));
  const db = writes[0]!.db;
  return commitLocalTransaction(db, () => {
    const current = inspect();
    if (current.pending.length) for (const write of writes) write.apply();
    return current.rows.map(row => row.record_id);
  });
};

export const changeLocalWeeklySeries = async (
  deps: CalendarDispatcherDeps, input: CalendarLocalSeriesChangeRequest,
): Promise<string[]> => {
  if (input?.action === 'alert') return setAlert(deps, input);
  if (!namesDate(input)
    || (input.action !== 'skip' && input.action !== 'end' && input.action !== 'reschedule')
    || input.action !== 'skip' && (typeof input.expected_series_revision !== 'string' || !/^[0-9a-f]{64}$/u.test(input.expected_series_revision))
    || input.action === 'reschedule' && !(keepsWeekday(input.series_id) && validReschedule(input.dates))) {
    throw new RpcError('invalid_args', 'Choose a current date of a repeating event to change.', 400);
  }
  const collection = deps.getCollection(input.slug);
  const capability = input.action === 'reschedule' ? 'update_event' : 'delete_event';
  if (!collection?.prepareVerifiedUpsert || !mayChange(deps, input.slug, collection, capability)) {
    throw new RpcError('forbidden', 'Changing a repeating event requires a writable Recued calendar.', 403);
  }
  const inspect = () => {
    if (deps.getCollection(input.slug) !== collection || !mayChange(deps, input.slug, collection, capability)
      || deps.instances.getIncarnation?.('calendar', input.slug) !== input.expected_incarnation) return changed();
    const anchor = collection.table.get(input.source_id);
    if (!anchor || seriesOf(anchor.event) !== input.series_id) return changed();
    const now = (deps.now ?? Date.now)();
    const series = input.action === 'skip' ? [anchor] : seriesRows(collection, anchor.event, input.series_id);
    const suffix = following(series, anchor.source_id);
    // A retry after a lost acknowledgement can read the already-applied outcome.
    if (input.action !== 'reschedule' && anchor.event.status === 'cancelled' && suffix.every(row => row.event.status === 'cancelled')) {
      return { rows: suffix, pending: [] };
    }
    const rows = suffix.filter(row => row.event.status === 'cancelled' || upcoming(row.event, now));
    const pending = activeRows(rows);
    if (input.action === 'reschedule') {
      const dates = input.dates;
      if (dates[0]!.source_id !== anchor.source_id || dates.length !== pending.length
        || pending.some((row, index) => row.source_id !== dates[index]!.source_id)) return changed();
      // The same request can confirm an applied move after a lost response.
      if (pending.every((row, index) => row.event.start_at === dates[index]!.start_at
        && row.event.end_at === dates[index]!.end_at)) return { rows: pending, pending: [] };
    }
    if (anchor.event.status === 'cancelled' || anchor.resource_version !== input.expected_version
      || !upcoming(anchor.event, now)
      || input.action !== 'skip' && input.expected_series_revision !== revisionOf(pending)) return changed();
    if (input.action === 'reschedule') {
      validateDates(series, pending, anchor.event, input.dates, now);
      return { rows: pending, pending };
    }
    return { rows, pending };
  };
  const { rows, pending } = inspect();
  if (!pending.length) return rows.map(row => row.record_id);
  const now = (deps.now ?? Date.now)();
  const writes = await Promise.all(pending.map((row, index) => {
    const dates = input.action === 'reschedule' ? input.dates[index] : undefined;
    const event: CanonicalEvent = dates
      ? { ...row.event, start_at: dates.start_at, end_at: dates.end_at, updated_at: now }
      : { ...row.event, status: 'cancelled', updated_at: now };
    return collection.prepareVerifiedUpsert!({ event, description_bytes: row.size_bytes }, row.resource_version);
  }));
  const db = writes[0]!.db;
  return commitLocalTransaction(db, () => {
    const current = inspect();
    if (current.pending.length) {
      for (const write of writes) {
        if (write.db !== db) throw new Error('Calendar occurrences must share the realm transaction.');
        write.apply();
      }
    }
    return current.rows.map(row => row.record_id);
  });
};

/** 2026-12-24 — the alert of a repeating event of Recued's own calendar on one date and every later one, for Chat and AI apps, as the
 *  event's own page sets it. */
export interface OwnerSeriesAlerts {
  /** The dates `set` is for, the one named first among them: how many, their weekdays, and the alerts each has. Throws `set`'s refusal. */
  dates(ref: CalendarEventRef): { readonly count: number; readonly days: readonly PursuitDay[]; readonly source_ids: readonly string[];
    readonly alerts: ReadonlyArray<readonly number[] | undefined> };
  /** Returns how many dates have it now. */
  set(ref: CalendarEventRef, alert_minutes: number | null): Promise<number>;
}
export const ownerSeriesAlerts = (deps: CalendarDispatcherDeps): OwnerSeriesAlerts => {
  const find = ({ slug, source_id }: CalendarEventRef) => {
    const collection = deps.getCollection(slug), row = collection?.table.get(source_id);
    const review = collection && row ? localWeeklySeriesReview(deps, slug, collection, row) : undefined;
    if (!collection || !row || !review?.alert) {
      throw new RpcError('invalid_args', 'That date is over, cancelled or not a repeating event of the local calendar. Use its next date.', 400);
    }
    return { collection, row, review: { ...review, alert: review.alert } };
  };
  return {
    dates: ref => {
      const { collection, row, review } = find(ref), rows = eventFrom(collection, row);
      return { ...review.alert, source_ids: rows.map(date => date.source_id), alerts: rows.map(({ event }) => calendarEventAlerts(event)) };
    },
    set: async (ref, alert_minutes) => {
      const { row, review } = find(ref);
      const changedIds = await setAlert(deps, { ...ref, action: 'alert', series_id: review.series_id, following: true, alert_minutes,
        expected_version: row.resource_version, expected_incarnation: deps.instances.getIncarnation?.('calendar', ref.slug) ?? changed() });
      return changedIds.length;
    },
  };
};
