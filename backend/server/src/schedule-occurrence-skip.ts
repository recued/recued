import type Database from 'better-sqlite3';
import { RpcError, type ScheduleSkipChange, type ScheduleSkipPreview, type ScheduleSkipState } from '@recued/contracts';
import { isFixedTimeCron, localMinuteAt, nextScheduleMatch, scheduleCronZone, scheduleHandledThrough, type Schedule } from '@recued/scheduler';
import { preapprovalHash } from './preapproval-invocations.js';
import { preapprovalLogicalEnabled } from './storage/preapproval-lifecycle.js';

/** Retirement for a moved schedule selection must leave the ordinary slot
 * available if the owner subsequently undoes the skip. */
export const SCHEDULE_REVIEW_SLOT_CHANGED = 'schedule_occurrence_changed';

interface SkipClockContext {
  now: () => number;
  serverTimeZone?: () => string | undefined;
  releaseReview?: (futureRef: string) => void;
  checkGrowth?: (bytes: number) => void;
}

const conflict = (message: string): never => { throw new RpcError('conflict', message, 409); };

export const activeScheduleReview = (db: Database.Database, scheduleId: string) =>
  db.prepare(`SELECT future_ref,due_at FROM preapproval_activations
    WHERE target_kind='next_schedule' AND target_key=? AND retired_at IS NULL`)
    .get(scheduleId) as { future_ref: string; due_at: number | null } | undefined;

/** The next live slot is the same for skipping and reviewing a run. */
export const nextScheduledOccurrence = (schedule: Parameters<typeof nextScheduleMatch>[0] & Parameters<typeof scheduleHandledThrough>[0],
  after: number, consumed: (at: number) => boolean,
  serverTimeZone?: string): number | null => {
  const zone = scheduleCronZone(schedule, serverTimeZone);
  const handledThrough = scheduleHandledThrough(schedule);
  const lastLocal = handledThrough !== null && isFixedTimeCron(schedule.cron_expression.trim().split(/\s+/))
    ? localMinuteAt(handledThrough, zone) : Number.NEGATIVE_INFINITY;
  let cursor = Math.max(after, handledThrough ?? after);
  for (;;) {
    const at = nextScheduleMatch(schedule, Math.floor(cursor / 60_000) * 60_000 + 60_000, zone);
    if (at === null) return null;
    if ((lastLocal === Number.NEGATIVE_INFINITY || localMinuteAt(at, zone) > lastLocal) && !consumed(at)) return at;
    cursor = at;
  }
};

export const createScheduleSkipClock = (db: Database.Database, store: {
  get: (id: string) => Schedule | null;
  set: (schedule: Schedule) => void;
  identity: (schedule: Schedule) => { incarnation: string; revision: number } | null;
  consumed: (id: string, occurrenceKey: string) => boolean;
}) => {
  const activeReview = (schedule: Schedule) => activeScheduleReview(db, schedule.schedule_id);
  const timeZone = (schedule: Schedule, context: SkipClockContext): string =>
    scheduleCronZone(schedule, context.serverTimeZone?.()) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const enabled = (schedule: Schedule): boolean =>
    preapprovalLogicalEnabled(db, 'next_schedule', schedule.schedule_id, schedule.enabled);
  const next = (schedule: Schedule, after: number, zone: string): number | null =>
    nextScheduledOccurrence(schedule, after, at => store.consumed(schedule.schedule_id, `due:${at}`), zone);
  const pendingAt = (schedule: Schedule, now: number): number | undefined => {
    const latest = schedule.skipped_occurrences?.at(-1);
    return latest !== undefined && latest > Math.max(now, schedule.last_run_at ?? now) ? latest : undefined;
  };
  const revision = (schedule: Schedule, action: ScheduleSkipChange['action'], at: number, zone: string,
    review: ReturnType<typeof activeReview>): string =>
    preapprovalHash({ identity: store.identity(schedule), action, at, zone, review: review?.future_ref ?? null,
      skip: schedule.occurrence_skip_revision ?? null });
  const requireSchedule = (id: string): Schedule => {
    const schedule = store.get(id);
    if (!schedule) throw new RpcError('not_found', 'Schedule no longer exists.', 404);
    if (schedule.mode === 'one_shot') conflict('Only recurring schedules can skip an occurrence.');
    return schedule;
  };
  const buildPreview = (schedule: Schedule, now: number, context: SkipClockContext): ScheduleSkipPreview => {
    if (!enabled(schedule)) conflict('Resume this schedule before skipping its next run.');
    if (pendingAt(schedule, now) !== undefined) conflict('This schedule already has an upcoming skip.');
    const zone = timeZone(schedule, context);
    const at = next(schedule, now, zone);
    if (at === null) return conflict('A future run could not be calculated for this schedule.');
    const review = activeReview(schedule);
    if (review && (!context.releaseReview || review.due_at !== at)) {
      conflict('The schedule has another run under review. Check that run before skipping.');
    }
    const withSkip = { ...schedule, skipped_occurrences: [...(schedule.skipped_occurrences ?? []), at] };
    return { run_at: at, following_run_at: next(withSkip, at, zone), time_zone: zone,
      revision: revision(schedule, 'skip', at, zone, review),
      ...(review?.due_at != null ? { reviewed_run_at: review.due_at } : {}) };
  };

  return {
    view(snapshot: Schedule, now: number, context: SkipClockContext): ScheduleSkipState | undefined {
      if (snapshot.mode === 'one_shot') return undefined;
      const pending = pendingAt(snapshot, now);
      const review = activeReview(snapshot);
      const canSkip = pending === undefined && enabled(snapshot)
        && (!review || (!!context.releaseReview && review.due_at !== null && review.due_at > now));
      const past = snapshot.skipped_occurrences?.at(pending === undefined ? -1 : -2);
      const zone = pending === undefined ? undefined : timeZone(snapshot, context);
      return { can_skip: canSkip, ...(past !== undefined && past <= now ? { last_skipped_at: past } : {}),
        ...(pending !== undefined && zone !== undefined ? { pending: {
          run_at: pending, time_zone: zone, undo_revision: revision(snapshot, 'undo', pending, zone, review),
          ...(review?.due_at != null ? { reviewed_run_at: review.due_at } : {}),
        } } : {}) };
    },
    preview(id: string, context: SkipClockContext): ScheduleSkipPreview {
      return db.transaction(() => buildPreview(requireSchedule(id), context.now(), context)).immediate();
    },
    change(input: ScheduleSkipChange, context: SkipClockContext): { schedule: Schedule; changed: boolean } {
      return db.transaction(() => {
        const schedule = requireSchedule(input.schedule_id);
        // A lost reply can be retried after the slot has passed. The previous
        // operation's identity survives ordinary fires and schedule edits.
        const operation = preapprovalHash(input);
        if (schedule.occurrence_skip_revision === operation) return { schedule, changed: false };
        const now = context.now();
        const zone = timeZone(schedule, context);
        const review = activeReview(schedule);
        const at = input.run_at;
        if (at <= now) conflict('This occurrence is already due. Reload the schedule to see its current state.');
        const skip = input.action === 'skip';
        const current = skip ? buildPreview(schedule, now, context) : undefined;
        if (skip
          ? current?.run_at !== at || current.revision !== input.expected_revision
          : pendingAt(schedule, now) !== at || revision(schedule, 'undo', at, zone, review) !== input.expected_revision) {
          conflict('This schedule or its review changed. Reload before changing the skip.');
        }
        if (review) {
          if (!context.releaseReview || review.due_at === null || review.due_at <= now)
            return conflict('A reviewed run is already due. Check its status before changing the skip.');
          context.releaseReview(review.future_ref);
        }
        const skips = schedule.skipped_occurrences ?? [];
        const updated: Schedule = { ...store.get(input.schedule_id)!, occurrence_skip_revision: operation,
          skipped_occurrences: skip ? [...skips, at] : skips.filter(time => time !== at) };
        updated.next_run_at = skip ? current!.following_run_at : next(updated, now, zone);
        context.checkGrowth?.(JSON.stringify(updated).length - JSON.stringify(schedule).length);
        store.set(updated);
        return { schedule: updated, changed: true };
      }).immediate();
    },
  };
};
