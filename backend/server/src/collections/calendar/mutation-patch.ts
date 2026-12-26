import { calendarAlertReminders, normalizeAllDaySpan, RpcError, type CalendarEventAlertSetting, type CanonicalEvent } from '@recued/contracts';
import type { CalendarProviderPatch } from './provider.js';

/** 2026-12-24 — whether a change is of the event's alert alone: the owner's own, which no guest is told of. */
export const changesOnlyAlert = (patch: object): boolean => {
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every(key => key === 'alert_minutes' || key === 'reminders');
};

// Check before working out all-day dates: empty text would turn into 1 January 1970.
// Zero is a time, and a calendar can also take a date written as text.
export const requireEventTime = (time: unknown): void => {
  if (time == null || (typeof time === 'string' && time.trim() === '')) {
    throw new RpcError('bad_request', 'CALENDAR_EVENT_WITHOUT_TIMES: an event needs a start and an end', 400);
  }
};

/** Review and dispatch use the same effective patch. Moves retain the event's
 * zone/all-day flag, and all-day times become calendar days before review. */
export const normalizeCalendarMutationPatch = (
  given: CalendarProviderPatch & { alert_minutes?: CalendarEventAlertSetting }, existing: CanonicalEvent,
): CalendarProviderPatch => {
  if (given.start_at !== undefined) requireEventTime(given.start_at);
  if (given.end_at !== undefined) requireEventTime(given.end_at);
  // D-407 slice 4 — an alert in minutes becomes the provider's one reminder; `null`, none; the usual one, nothing set.
  const { alert_minutes: alert, ...rest } = given;
  const input: CalendarProviderPatch = alert === undefined ? rest : { ...rest, reminders: calendarAlertReminders(alert) };
  const moves = input.start_at !== undefined || input.end_at !== undefined;
  const patch = moves ? {
    ...input,
    ...(input.timezone === undefined || input.timezone === '' ? { timezone: existing.timezone || 'UTC' } : {}),
    ...(input.is_all_day === undefined ? { is_all_day: existing.is_all_day } : {}),
  } : input;
  const allDay = patch.is_all_day ?? existing.is_all_day;
  const becomesAllDay = patch.is_all_day === true && !existing.is_all_day;
  if (!allDay || (!moves && !becomesAllDay)) return patch;
  const days = normalizeAllDaySpan(patch.start_at ?? existing.start_at,
    patch.end_at ?? existing.end_at, patch.timezone || existing.timezone);
  return {
    ...patch,
    ...(patch.start_at !== undefined || days.start_at !== existing.start_at ? { start_at: days.start_at } : {}),
    ...(patch.end_at !== undefined || days.end_at !== existing.end_at ? { end_at: days.end_at } : {}),
  };
};
