import { RpcError, isWorkingDayCalendarId, readMonthlyWorkingDay, readWorkingDayClosedDates, workingDayClosedDates,
  type WorkingDayCalendar, type WorkingDayCalendarDraft, type WorkingDayCalendarReview, type WorkingDayCalendarRunChange,
  type WorkingDayCalendarTiming } from '@recued/contracts';
import { cronMatchesAt, scheduleCronZone, type Schedule } from '@recued/scheduler';
import { estimateSize } from '@recued/storage-gate';
import { emitSchedule } from './events/emit-sites.js';
import { commitLocalTransaction } from './local-transaction.js';
import { preapprovalHash } from './preapproval-invocations.js';
import { activeScheduleReview, nextScheduledOccurrence } from './schedule-occurrence-skip.js';
import type { ScheduleHandlerDeps } from './schedule-handler.js';
import type { ScheduleStore } from './schedule-store.js';

export const isWorkingDayCron = (cron: string): boolean => readMonthlyWorkingDay(cron.trim().split(/\s+/)) !== null;

export const hasNewTiming = (
  current: Schedule, next: Pick<Schedule, 'cron_expression' | 'working_day_closed_dates' | 'working_day_calendar'>,
): boolean => current.cron_expression !== next.cron_expression
  || JSON.stringify(current.working_day_closed_dates) !== JSON.stringify(next.working_day_closed_dates)
  || preapprovalHash(current.working_day_calendar ?? null) !== preapprovalHash(next.working_day_calendar ?? null);

const stale = (): never => { throw new RpcError('resource_changed', 'The calendar, linked bookings, or schedules changed. Review the calendar again.', 409); };

export const resolveWorkingDayCalendar = (store: ScheduleStore, choice: unknown, cron: string): WorkingDayCalendarTiming | undefined => {
  if (choice === undefined || choice === null) return undefined;
  if (!isWorkingDayCron(cron)) throw new RpcError('bad_request', 'Choose first or last working day to use a closure calendar.', 400);
  if (typeof choice !== 'object' || !('calendar_id' in choice) || !isWorkingDayCalendarId(choice.calendar_id)
    || !('revision' in choice) || !Number.isSafeInteger(choice.revision)) {
    throw new RpcError('bad_request', 'Choose a saved closure calendar.', 400);
  }
  const calendar = store.workingDayCalendars?.get(choice.calendar_id);
  if (!calendar || calendar.revision !== choice.revision) return stale();
  return { calendar_id: calendar.calendar_id, closed_dates: calendar.closed_dates };
};

export const nextRecurringRun = (store: ScheduleStore, schedule: Schedule, now: number, zone?: string): number | null =>
  nextScheduledOccurrence(schedule, now, at => store.wasPreapprovalOccurrenceConsumed?.(schedule.schedule_id, `due:${at}`) === true, zone);

const lastAdmittedRun = (store: ScheduleStore, id: string): number => {
  const row = store.realmDatabase?.prepare(`SELECT o.occurrence_key FROM preapproval_occurrences o
    JOIN preapproval_resource_identity i ON i.kind=o.target_kind AND i.key=o.target_key AND i.incarnation=o.incarnation
    WHERE o.target_kind='next_schedule' AND o.target_key=? AND o.occurrence_key LIKE 'due:%'
      AND (o.future_ref IS NULL OR o.payload_hash != '')
    ORDER BY o.sequence DESC LIMIT 1`).get(id) as { occurrence_key: string } | undefined;
  const at = row ? Number(row.occurrence_key.slice(4)) : Number.NEGATIVE_INFINITY;
  return Number.isSafeInteger(at) ? at : Number.NEGATIVE_INFINITY;
};

/** New times count from this minute on: read against the last run, an hour that had already gone by would count as
 * missed and run at once. A skip stays only where the schedule still runs.
 * A calendar change can move an already handled monthly occurrence later.
 * Advance through the moved slot, also when the original run is still settling. */
export const applyNewTiming = (store: ScheduleStore, current: Schedule, timing: Schedule, now: number, zone?: string): Schedule => {
  const parts = timing.cron_expression.trim().split(/\s+/);
  const dates = workingDayClosedDates(timing);
  const edited: Schedule = {
    ...timing,
    recurrence_effective_at: Math.floor(now / 60_000) * 60_000,
    missed_answer: undefined,
    skipped_occurrences: timing.skipped_occurrences?.filter(at => at <= now || cronMatchesAt(parts, new Date(at), zone, dates)),
  };
  if (current.cron_expression === timing.cron_expression && (current.working_day_calendar || timing.working_day_calendar)) {
    const next = nextRecurringRun(store, edited, now, zone);
    const last = Math.max(current.last_run_at ?? Number.NEGATIVE_INFINITY, lastAdmittedRun(store, current.schedule_id));
    if (next !== null && Number.isFinite(last)) {
      const month = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'numeric', timeZone: zone }).format;
      const prior = nextRecurringRun(store, current, now, zone);
      const slot = cronMatchesAt(parts, new Date(Math.floor(last / 60_000) * 60_000), zone, workingDayClosedDates(current));
      if (month(next) === month(last) && next !== prior && (slot || prior === null || month(prior) !== month(last))) {
        edited.recurrence_effective_at = next;
      }
    }
  }
  return edited;
};

type CalendarDeps = Pick<ScheduleHandlerDeps, 'store' | 'gate' | 'now' | 'serverTimeZone' | 'eventBus' | 'reviewBookingClosures'>;

const readDraft = (draft: WorkingDayCalendarDraft): WorkingDayCalendarDraft => {
  if (!draft || !isWorkingDayCalendarId(draft.calendar_id) || !Number.isSafeInteger(draft.expected_revision)
    || draft.expected_revision < 0 || typeof draft.name !== 'string' || !draft.name.trim()
    || draft.name.trim().length > 120 || /\p{Cc}/u.test(draft.name.trim())) {
    throw new RpcError('bad_request', 'Enter a closure calendar name up to 120 characters.', 400);
  }
  try {
    return { calendar_id: draft.calendar_id, expected_revision: draft.expected_revision,
      name: draft.name.trim(), closed_dates: readWorkingDayClosedDates(draft.closed_dates) };
  } catch (error) {
    throw new RpcError('bad_request', error instanceof Error ? error.message : 'Choose valid closed dates.', 400);
  }
};

const calendarStorage = (store: ScheduleStore) => {
  if (!store.realmDatabase || !store.workingDayCalendars) {
    throw new RpcError('not_ready', 'Closure calendars are unavailable on this server.', 503);
  }
  return { db: store.realmDatabase, calendars: store.workingDayCalendars };
};

const planChange = (deps: CalendarDeps, input: WorkingDayCalendarDraft) => {
  const draft = readDraft(input);
  const { store } = deps;
  const { calendars, db } = calendarStorage(store);
  const before = calendars.get(draft.calendar_id);
  if ((before?.revision ?? 0) !== draft.expected_revision) return stale();
  const sameDates = before && JSON.stringify(before.closed_dates) === JSON.stringify(draft.closed_dates);
  const calendar: WorkingDayCalendar = sameDates && before.name === draft.name ? before : {
    calendar_id: draft.calendar_id, name: draft.name, closed_dates: draft.closed_dates, revision: draft.expected_revision + 1,
  };
  const now = deps.now?.() ?? Date.now(), serverZone = deps.serverTimeZone?.();
  const updates: Schedule[] = [];
  const changes: WorkingDayCalendarRunChange[] = [];
  let growth = estimateSize(calendar) - (before ? estimateSize(before) : 0);
  const snapshots = sameDates ? [] : store.list().filter(row => row.working_day_calendar?.calendar_id === draft.calendar_id);
  for (const schedule of snapshots) {
    if (activeScheduleReview(db, schedule.schedule_id)) {
      throw new RpcError('conflict', 'Remove the next run’s approval before editing its closure calendar.', 409);
    }
    const zone = scheduleCronZone(schedule, serverZone);
    const updated = applyNewTiming(store, schedule, {
      ...schedule, working_day_calendar: { calendar_id: draft.calendar_id, closed_dates: draft.closed_dates },
    }, now, zone);
    updated.next_run_at = nextRecurringRun(store, updated, now, zone);
    const previousRun = schedule.next_run_at ?? nextRecurringRun(store, schedule, now, zone);
    if (previousRun !== updated.next_run_at) changes.push({
      schedule_id: schedule.schedule_id, recipe_id: schedule.recipe_id,
      ...(schedule.dish_id ? { dish_id: schedule.dish_id } : {}),
      time_zone: zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      before_run_at: previousRun, after_run_at: updated.next_run_at,
    });
    growth += estimateSize(updated) - estimateSize(schedule);
    updates.push(updated);
  }
  const previousDates = new Set(before?.closed_dates);
  const booking_impact = sameDates ? undefined
    : deps.reviewBookingClosures?.(draft.calendar_id, draft.closed_dates.filter(date => !previousDates.has(date)), now);
  // Recompute on save inside the write transaction. Timing's minute fence can
  // advance without changing the reviewed runs, so compare the resulting slots.
  const review: WorkingDayCalendarReview = {
    review_id: preapprovalHash({ draft, snapshots, changes, next: updates.map(row => row.next_run_at), booking_impact }),
    changes,
    ...(booking_impact?.links.length ? { booking_impact } : {}),
  };
  return { calendar, review, updates, growth };
};

export const reviewWorkingDayCalendar = (deps: CalendarDeps, input: WorkingDayCalendarDraft): WorkingDayCalendarReview =>
  planChange(deps, input).review;

export const saveWorkingDayCalendar = (deps: CalendarDeps, input: WorkingDayCalendarDraft & { review_id: string }): { calendar: WorkingDayCalendar } => {
  const { db, calendars } = calendarStorage(deps.store);
  const result = commitLocalTransaction(db, () => {
    const planned = planChange(deps, input);
    if (input.review_id !== planned.review.review_id) return stale();
    if (planned.growth > 0 && deps.gate) {
      const check = deps.gate.canWrite(planned.growth);
      if (!check.ok) throw new RpcError('storage_pressure', 'There is not enough storage to save the closure calendar.', 507);
    }
    calendars.set(planned.calendar);
    for (const schedule of planned.updates) deps.store.set(schedule);
    return { calendar: planned.calendar };
  });
  emitSchedule(deps.eventBus, 'updated');
  return result;
};
