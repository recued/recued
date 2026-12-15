export type WorkingDayPosition = 'first' | 'last';

export const WORKING_DAY_CRON_PRESETS = [
  { position: 'first', label: 'First working day', expression: '0 9 FW * *' },
  { position: 'last', label: 'Last working day', expression: '0 9 LW * *' },
] as const;

export interface MonthlyWorkingDay {
  position: WorkingDayPosition;
  time: string;
}

/** The two monthly selectors require a single wall-clock time. Alpha tokens
 * also keep older cron readers from firing these as ordinary monthly rows. */
export const readMonthlyWorkingDay = (parts: readonly string[]): MonthlyWorkingDay | null => {
  const [minute, hour, day, month, weekday] = parts;
  const position = day === 'FW' ? 'first' : day === 'LW' ? 'last' : null;
  if (parts.length !== 5 || position === null || month !== '*' || weekday !== '*'
    || minute === undefined || !/^\d{1,2}$/.test(minute) || Number(minute) > 59
    || hour === undefined || !/^\d{1,2}$/.test(hour) || Number(hour) > 23) return null;
  return { position, time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}` };
};

export const workingDayCron = (position: WorkingDayPosition, time: string): string => {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Choose a time for the working-day schedule.');
  const [hour, minute] = time.split(':');
  return `${Number(minute)} ${Number(hour)} ${position === 'first' ? 'FW' : 'LW'} * *`;
};

const isClosedDate = (date: unknown): date is string => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const at = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === date;
};

export const readWorkingDayClosedDates = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 366 || !value.every(isClosedDate)) {
    throw new Error('Enter up to 366 closed dates in YYYY-MM-DD format.');
  }
  return [...new Set(value)].sort();
};

export interface WorkingDayCalendarTiming {
  calendar_id: string;
  closed_dates: string[];
}

export interface WorkingDayCalendar extends WorkingDayCalendarTiming {
  name: string;
  revision: number;
}

export const isWorkingDayCalendarId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id);

export type WorkingDayCalendarSelection = Pick<WorkingDayCalendar, 'calendar_id' | 'revision'>;

export interface WorkingDayCalendarDraft extends WorkingDayCalendarTiming {
  name: string;
  expected_revision: number;
}

export interface WorkingDayCalendarRunChange {
  schedule_id: string;
  recipe_id: string;
  dish_id?: string;
  time_zone: string;
  before_run_at: number | null;
  after_run_at: number | null;
}

export interface WorkingDayCalendarReview {
  review_id: string;
  changes: WorkingDayCalendarRunChange[];
  booking_impact?: WorkingDayCalendarBookingImpact;
}

export interface WorkingDayCalendarBookingImpact {
  links: Array<{ endpoint_id: string; name: string; time_zone: string }>;
  appointments: Array<{ endpoint_id: string; booking_id: string; title: string; start_at: number; end_at: number }>;
}

export const workingDayClosedDates = (schedule: {
  working_day_closed_dates?: readonly string[];
  working_day_calendar?: WorkingDayCalendarTiming;
}): readonly string[] | undefined => {
  const shared = schedule.working_day_calendar?.closed_dates;
  if (!shared?.length) return schedule.working_day_closed_dates;
  if (!schedule.working_day_closed_dates?.length) return shared;
  return [...new Set([...shared, ...schedule.working_day_closed_dates])];
};

export interface ScheduleWorkingDayPreviewRequest {
  schedule_id?: string;
  cron_expression: string;
  working_day_closed_dates?: string[];
  working_day_calendar?: WorkingDayCalendarSelection | null;
}

export interface ScheduleWorkingDayPreview {
  time_zone: string;
  next_runs: number[];
}
