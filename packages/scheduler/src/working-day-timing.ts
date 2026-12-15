import { calendarWallClockCandidates, zoneOffsetMsAt, type MonthlyWorkingDay } from '@recued/contracts';

const MINUTE_MS = 60_000;

const monthStart = (at: number, zone: string): Date => {
  const local = new Date(at + zoneOffsetMsAt(at, zone));
  local.setUTCDate(1);
  local.setUTCHours(0, 0, 0, 0);
  return local;
};

function occurrenceInMonth(
  month: Date,
  rule: MonthlyWorkingDay,
  zone: string,
  closedDates: ReadonlySet<string>,
): number | undefined {
  const date = new Date(month);
  const monthIndex = month.getUTCMonth();
  const direction = rule.position === 'first' ? 1 : -1;
  if (direction < 0) date.setUTCMonth(monthIndex + 1, 0);
  while (date.getUTCMonth() === monthIndex) {
    const weekday = date.getUTCDay();
    const isoDate = date.toISOString().slice(0, 10);
    if (weekday >= 1 && weekday <= 5 && !closedDates.has(isoDate)) {
      // Like fixed-time cron, a repeated local minute has one occurrence.
      // An absent local minute has no occurrence on that date.
      return calendarWallClockCandidates(`${isoDate}T${rule.time}`, zone)[0];
    }
    date.setUTCDate(date.getUTCDate() + direction);
  }
  return undefined;
}

export function nextMonthlyWorkingDay(
  rule: MonthlyWorkingDay,
  from: number,
  maxMinutes: number,
  zone: string,
  closedDates: readonly string[],
): number | null {
  if (maxMinutes <= 0) return null;
  const until = from + Math.ceil(maxMinutes) * MINUTE_MS;
  const lastMonth = monthStart(until, zone);
  const closed = new Set(closedDates);
  for (const month = monthStart(from, zone); month <= lastMonth; month.setUTCMonth(month.getUTCMonth() + 1)) {
    const occurrence = occurrenceInMonth(month, rule, zone, closed);
    if (occurrence !== undefined && occurrence >= from && occurrence < until) return occurrence;
  }
  return null;
}
