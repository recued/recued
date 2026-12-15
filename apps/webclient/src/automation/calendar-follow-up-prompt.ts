import type { CalendarFollowUpPromptAnchor, CalendarFollowUpPromptIssue, PromptSchedule } from '@recued/contracts';

export const calendarFollowUpTimingText = ({ minutes_after_end: minutes }: CalendarFollowUpPromptAnchor): string =>
  `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} after the event ends`;

export const calendarFollowUpIssueText = (issue: CalendarFollowUpPromptIssue): string => ({
  event_cancelled: 'The calendar event was cancelled. The follow-up was skipped.',
  event_changed: 'The event no longer has a supported end time. Check the calendar event.',
  unconfirmed: 'Recued could not verify this event. Check its calendar and resume the prompt.',
})[issue];

export const calendarFollowUpPromptStatus = (row: PromptSchedule): string => {
  if (row.calendar_issue) return row.calendar_issue === 'event_cancelled' ? 'Skipped' : 'Needs attention';
  if (row.enabled) return 'Scheduled';
  if (row.calendar_resume_available) return 'Paused';
  const outcome = row.last_outcome?.status ?? row.last_status;
  return outcome === 'finished' || outcome === 'completed' ? 'Finished'
    : outcome === 'needs_approval' ? 'Needs approval'
    : outcome === 'queued' ? 'Queued' : outcome === 'running' ? 'Running'
    : outcome === 'failed' || outcome === 'interrupted' || outcome === 'needs_attention' ? 'Needs attention'
    : 'No future runs';
};
