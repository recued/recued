/** Shared read-only selection logic. Later execution and authority gates still apply. */
import type { Schedule } from '@recued/scheduler';
import { cronMatchesAt, isScheduleOccurrenceSkipped, resolveMissedAction, scheduleCronZone } from '@recued/scheduler';
import { MAIL_FACT_EVENT_PLATFORM, triggerDispatchRejection, workingDayClosedDates, type TriggerDispatchRejection, type EventTrigger } from '@recued/contracts';
import { eventPath, matchesPattern, RUN_OUTCOME_PLATFORM, type WarehouseEvent } from '@recued/warehouse-events';

export const isTriggerRunOutcomeLoop = (trigger: Pick<EventTrigger, 'trigger_id' | 'recipe_id'>, event: WarehouseEvent,
  origin: (id: string) => Pick<EventTrigger, 'recipe_id'> | null): boolean => {
  if (event.platform !== RUN_OUTCOME_PLATFORM) return false;
  const id = event.record?.origin_trigger_id;
  return id === trigger.trigger_id || typeof id === 'string' && origin(id)?.recipe_id === trigger.recipe_id;
};

export const selectRecurringScheduleTick = (schedule: Schedule, at: number, serverTimeZone?: string): 'regular' | 'fire' | 'ask' | 'skip' | 'none' => {
  const parts = schedule.cron_expression.trim().split(/\s+/);
  if (parts.length !== 5) return 'none';
  // One zone for the match and the missed-run count: read in two, a daily cron
  // also "caught up" every day at the host's hour (`scheduleCronZone`).
  const zone = scheduleCronZone(schedule, serverTimeZone);
  const minute = Math.floor(at / 60_000) * 60_000;
  if (isScheduleOccurrenceSkipped(schedule, minute, zone)) return 'none';
  return cronMatchesAt(parts, new Date(minute), zone, workingDayClosedDates(schedule))
    ? 'regular' : resolveMissedAction(schedule, at, serverTimeZone);
};
export const triggerEventRejection = (trigger: EventTrigger, event: WarehouseEvent): TriggerDispatchRejection | { reason: 'event_pattern' } | null => {
  if (!matchesPattern(trigger.pattern, eventPath(event.platform, event.slug, event.entity_type, event.event_kind))) return { reason: 'event_pattern' };
  if (trigger.filter !== undefined || trigger.fields !== undefined || event.platform === MAIL_FACT_EVENT_PLATFORM) {
    return triggerDispatchRejection(trigger, { record_id: event.record_id, at: event.at, platform: event.platform, slug: event.slug, entity_type: event.entity_type,
      ...(event.prev === undefined ? {} : { prev: event.prev }), ...(event.record === undefined ? {} : { record: event.record }),
      ...(event.changed_fields === undefined ? {} : { changed_fields: event.changed_fields }) });
  }
  return null;
};

export const selectTriggerEvent = (trigger: EventTrigger, event: WarehouseEvent): boolean =>
  triggerEventRejection(trigger, event) === null;
