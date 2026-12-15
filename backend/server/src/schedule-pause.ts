import type Database from 'better-sqlite3';
import { RpcError, type SchedulePauseChange, type SchedulePausePreview, type SchedulePauseState } from '@recued/contracts';
import { scheduleCronZone, type Schedule } from '@recued/scheduler';
import { preapprovalHash } from './preapproval-invocations.js';
import { activeScheduleReview, nextScheduledOccurrence } from './schedule-occurrence-skip.js';
import { preapprovalLogicalEnabled } from './storage/preapproval-lifecycle.js';

interface PauseClockContext {
  now(): number;
  serverTimeZone?: () => string | undefined;
  releaseReview?: (futureRef: string) => void;
  checkGrowth?: (bytes: number) => void;
}

type ActiveReview = ReturnType<typeof activeScheduleReview>;
const conflict = (message: string): never => { throw new RpcError('conflict', message, 409); };

export const createSchedulePauseClock = (db: Database.Database, store: {
  get(id: string): Schedule | null;
  set(schedule: Schedule): void;
  identity(schedule: Schedule): { incarnation: string; revision: number } | null;
  consumed(id: string, occurrenceKey: string): boolean;
}) => {
  const zoneFor = (schedule: Schedule, context: PauseClockContext) =>
    scheduleCronZone(schedule, context.serverTimeZone?.()) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const isArmed = (schedule: Schedule) =>
    preapprovalLogicalEnabled(db, 'next_schedule', schedule.schedule_id, schedule.enabled);
  const canPause = (schedule: Schedule, review: ActiveReview, now: number, context: PauseClockContext) =>
    isArmed(schedule) && (!review || (!!context.releaseReview && review.due_at !== null && review.due_at > now));
  const revision = (schedule: Schedule, until: number | null, zone: string, first: number | null, review: ActiveReview) =>
    preapprovalHash({ identity: store.identity(schedule), previous_until: schedule.pause_until_at ?? null,
      until, zone, first, review: review?.future_ref ?? null });
  const firstRun = (schedule: Schedule, until: number, zone: string) =>
    nextScheduledOccurrence({ ...schedule, pause_until_at: until }, until - 1,
      at => store.consumed(schedule.schedule_id, `due:${at}`), zone);
  const requireRecurring = (id: string): Schedule => {
    const schedule = store.get(id);
    if (!schedule) throw new RpcError('not_found', 'Schedule no longer exists.', 404);
    if (schedule.mode === 'one_shot') conflict('Choose a recurring recipe schedule.');
    return schedule;
  };
  const preview = (schedule: Schedule, until: number, now: number, zone: string, review: ActiveReview,
    context: PauseClockContext): SchedulePausePreview => {
    if (until <= now) throw new RpcError('bad_request', 'Choose a future resume time.', 400);
    if (!canPause(schedule, review, now, context)) {
      conflict(review ? 'Resolve the reviewed run before changing this pause.' : 'Resume this schedule before setting a timed pause.');
    }
    const first = firstRun(schedule, until, zone);
    if (first === null) return conflict('A future run could not be calculated for this schedule.');
    return { schedule_id: schedule.schedule_id, until_at: until, first_run_at: first, time_zone: zone,
      revision: revision(schedule, until, zone, first, review),
      ...(review?.due_at != null ? { reviewed_run_at: review.due_at } : {}) };
  };
  return {
    view(schedule: Schedule, now: number, context: PauseClockContext): SchedulePauseState | undefined {
      if (schedule.mode === 'one_shot') return undefined;
      const zone = zoneFor(schedule, context);
      const review = activeScheduleReview(db, schedule.schedule_id);
      const until = schedule.pause_until_at;
      return { time_zone: zone, can_pause: canPause(schedule, review, now, context),
        ...(isArmed(schedule) && until !== undefined && until > now ? { pending: {
          until_at: until,
          first_run_at: firstRun(schedule, until, zone),
          resume_revision: revision(schedule, null, zone, null, review),
        } } : {}) };
    },
    preview(id: string, until: number, context: PauseClockContext): SchedulePausePreview {
      return db.transaction(() => {
        const schedule = requireRecurring(id);
        return preview(schedule, until, context.now(), zoneFor(schedule, context), activeScheduleReview(db, id), context);
      }).immediate();
    },
    change(input: SchedulePauseChange, context: PauseClockContext): { schedule: Schedule; changed: boolean } {
      return db.transaction(() => {
        const schedule = requireRecurring(input.schedule_id);
        const operation = preapprovalHash(input);
        if (schedule.pause_revision === operation) return { schedule, changed: false };
        const now = context.now();
        const zone = zoneFor(schedule, context);
        const review = activeScheduleReview(db, schedule.schedule_id);
        const until = input.until_at;
        if (until === null) {
          if (!schedule.enabled || review || schedule.pause_until_at === undefined || schedule.pause_until_at <= now
            || revision(schedule, null, zone, null, review) !== input.expected_revision) {
            return conflict('This timed pause changed. Reload the schedule before resuming.');
          }
        } else if (preview(schedule, until, now, zone, review, context).revision !== input.expected_revision) {
          return conflict('This schedule or its review changed. Preview the pause again.');
        }
        if (review) context.releaseReview!(review.future_ref);
        const current = store.get(schedule.schedule_id)!;
        const cutoff = until ?? now;
        const updated: Schedule = { ...current, pause_until_at: cutoff, pause_revision: operation, missed_answer: undefined,
          next_run_at: firstRun(current, cutoff, zone) };
        context.checkGrowth?.(JSON.stringify(updated).length - JSON.stringify(current).length);
        store.set(updated);
        return { schedule: updated, changed: true };
      }).immediate();
    },
  };
};
