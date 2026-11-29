export type TaskRepeatFrequency = 'weekly' | 'monthly';
export type TaskRepeatMode = 'on_schedule' | 'after_completion';

export const SCHEDULE_REPEAT_CHOICES = [
  ['daily', 'Every day'], ['weekdays', 'Every weekday'], ['weekly', 'Every week'],
  ['selected_days', 'Selected weekdays'], ['monthly', 'Every month'], ['custom', 'Custom schedule'],
] as const;

export interface TaskRepeatOptions {
  frequency: TaskRepeatFrequency;
  mode: TaskRepeatMode;
  time_zone: string;
}

export interface TaskRepeatOccurrence {
  task_id: string;
  scheduled_due_at: number;
  due_at: number | null;
  status: 'open' | 'completed' | 'skipped' | 'removed';
  completed_at?: number;
}

export interface TaskRepeatSnapshot extends TaskRepeatOptions {
  series_id: string;
  revision: number;
  paused: boolean;
  head_task_id: string;
  occurrence: TaskRepeatOccurrence;
  occurrences: TaskRepeatOccurrence[];
}

export interface TaskRepeatChangeRequest {
  id: string;
  expected_revision: number;
  action: 'pause' | 'resume' | 'skip';
}

export const readTaskRepeatOptions = (value: unknown): TaskRepeatOptions | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { frequency, mode, time_zone } = value as Record<string, unknown>;
  if (Object.keys(value).some(key => key !== 'frequency' && key !== 'mode' && key !== 'time_zone')
    || (frequency !== 'weekly' && frequency !== 'monthly')
    || (mode !== 'on_schedule' && mode !== 'after_completion')
    || typeof time_zone !== 'string' || !time_zone || time_zone.length > 100) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: time_zone });
  } catch {
    return undefined;
  }
  return { frequency, mode, time_zone };
};
