/** A `core.watch.time` window: when a timer recipe may run (D-115 Phase 6).
 *
 *  ⛔ ONE RULE, TWO READERS. The server's time watcher decides with it whether a
 *  tick runs the recipe (`packages/ingredients/src/watchers/time.ts`), and the
 *  webclient says with it when the recipe really runs and when it runs next
 *  (`packages/ui-shared/src/time-window.ts`). A timer recipe checks every N
 *  minutes but runs only inside its window, so "Runs every 10 minutes" was the
 *  wrong time for 124 shipped recipes (owner, 2026-10-05: "use a real time in
 *  the message"). Two copies of the rule would let the screen promise a run the
 *  watcher refuses.
 *
 *  The window is read on the server's own wall clock: the zone D-269 resolves
 *  (declared, or the host's), the same clock its cron schedules run on. */

/** The window as the gate declares it, already resolved. */
export interface TimeWindow {
  /** 0 or 7 = Sunday, 1 = Monday … 6 = Saturday. Absent: any day. Empty: never. */
  readonly weekdays?: readonly number[];
  /** Hours 0-23 (end may be 24); the range is half-open [start, end) and wraps
   *  midnight when start > end. Absent: from midnight / until midnight. */
  readonly start_hour?: number;
  readonly end_hour?: number;
  /** The timer runs the recipe once on each day the window opens, not at every check
   *  in it ({@link onceADayRuns}). */
  readonly once_a_day?: boolean;
}

/** A wall clock reading: the day of the week (0 = Sunday), the hour and the
 *  minute. */
export interface WallClock {
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

/** One formatter per zone: building one is the expensive part, and a screen
 *  reads many instants in the same zone. */
const formatters = new Map<string, Intl.DateTimeFormat | null>();
const formatterFor = (timeZone: string): Intl.DateTimeFormat | null => {
  if (!formatters.has(timeZone)) {
    let made: Intl.DateTimeFormat | null = null;
    try {
      made = new Intl.DateTimeFormat('en-US', {
        timeZone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
      });
    } catch {
      // An unknown zone reads as this process's own, as the watcher did before.
    }
    formatters.set(timeZone, made);
  }
  return formatters.get(timeZone) ?? null;
};

/** The day, hour and minute at `epochMs` in `timeZone` (an IANA zone), or in
 *  this process's own zone when none is given or the zone is unknown. */
export const wallClockAt = (epochMs: number, timeZone?: string): WallClock => {
  const formatter = timeZone === undefined ? null : formatterFor(timeZone);
  if (formatter !== null) {
    const parts = formatter.formatToParts(new Date(epochMs));
    const day = WEEKDAY_INDEX[parts.find((part) => part.type === 'weekday')?.value ?? ''];
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    const minute = Number(parts.find((part) => part.type === 'minute')?.value);
    if (day !== undefined && Number.isInteger(hour) && Number.isInteger(minute)) {
      return { day, hour: hour % 24, minute };
    }
  }
  const date = new Date(epochMs);
  return { day: date.getDay(), hour: date.getHours(), minute: date.getMinutes() };
};

/** Whether the window holds at this wall clock (its day and hour). */
export const isWithinTimeWindow = (window: TimeWindow, at: Pick<WallClock, 'day' | 'hour'>): boolean => {
  if (window.weekdays !== undefined) {
    const sunday = at.day === 0 && window.weekdays.includes(7);
    if (!window.weekdays.includes(at.day) && !sunday) return false;
  }
  if (window.start_hour !== undefined || window.end_hour !== undefined) {
    const start = window.start_hour ?? 0;
    const end = window.end_hour ?? 24;
    if (start === end) return false;
    const inside = start < end
      ? at.hour >= start && at.hour < end
      // Overnight: [start, 24) ∪ [0, end).
      : at.hour >= start || at.hour < end;
    if (!inside) return false;
  }
  return true;
};

const HOUR_MS = 3_600_000;

/** When the window that is open at `at` opened, or the one that opened earlier the same
 *  day and is shut again; `null` when none did. A window with no hours opens at midnight. */
export const timeWindowOpenedAt = (window: TimeWindow, at: number, timeZone?: string): number | null => {
  const now = wallClockAt(at, timeZone);
  const open = isWithinTimeWindow(window, now);
  const allDay = (window.start_hour ?? 0) === 0 && (window.end_hour ?? 24) === 24;
  let here: WallClock = now;
  // Back over the zone's own hours: a day has 25 when its clock is set back.
  for (let hour = at - now.minute * 60_000 - (at % 60_000), back = 0; back < 25; hour -= HOUR_MS, back += 1) {
    const before = wallClockAt(hour - HOUR_MS, timeZone);
    if (isWithinTimeWindow(window, here)
      && (!isWithinTimeWindow(window, before) || (allDay && before.day !== here.day))) return hour;
    if (!open && before.day !== now.day) return null;
    here = before;
  }
  return null;
};

/** A dish's newest run, as its record has it. */
export interface TimerLastRun {
  readonly started_at: number;
  readonly commit_status: string;
}

/** A run that took place. Waiting for the owner's answer counts: a second one would ask again. */
const RAN: ReadonlySet<string> = new Set(['succeeded', 'awaiting_approval', 'awaiting_peer']);

/** Whether `last` was the day's run, of the window that is open at `at` or was open earlier that day. */
export const dayRunDone = (
  window: TimeWindow,
  at: number,
  last: TimerLastRun | null | undefined,
  timeZone?: string,
): boolean =>
  last != null && RAN.has(last.commit_status)
  && last.started_at >= (timeWindowOpenedAt(window, at, timeZone) ?? Number.POSITIVE_INFINITY);

/** What a check of a `once_a_day` window asks of its dish: the newest run since the window
 *  opened, and since when the dish's timer is on. */
export interface TimerDay {
  readonly last: TimerLastRun | null;
  readonly on_since: number;
}

/** Whether a check at `at` runs a `once_a_day` recipe.
 *
 *  ⛔ Hourly checks in an 8-10 window ran the recipe twice, so 98 shipped recipes sent their
 *  message twice every morning, and not at all when the computer slept through those hours
 *  (measured 2027-01-01).
 *  - Window open: yes, until a run took place. One that failed is tried again at the next check.
 *  - Window shut: only when it opened earlier the same day and NOTHING ran since, with the
 *    timer on all that time: the computer slept, or Recued was off. A run that failed is
 *    not tried again after the window, or an account that is down all day would fail every hour
 *    and switch its automation off. */
export const onceADayRuns = (
  window: TimeWindow,
  at: number,
  dayOf: (opened_at: number) => TimerDay,
  timeZone?: string,
): boolean => {
  const opened = timeWindowOpenedAt(window, at, timeZone);
  if (opened === null) return false;
  const { last, on_since } = dayOf(opened);
  return isWithinTimeWindow(window, wallClockAt(at, timeZone))
    ? last === null || !RAN.has(last.commit_status)
    : last === null && on_since <= opened;
};
