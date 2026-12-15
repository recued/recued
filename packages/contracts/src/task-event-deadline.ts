import { isReminderEventLead, readReminderEventReference, reminderEventIssueText, type ReminderEventReference } from './reminder.js';

export interface TaskEventDeadlineInput {
  event: ReminderEventReference;
  lead_minutes: number;
}

export interface TaskEventDeadline extends TaskEventDeadlineInput {
  status: 'following' | 'event_cancelled' | 'event_changed';
}

export const readTaskEventDeadlineInput = (value: unknown): TaskEventDeadlineInput | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const input = value as Record<string, unknown>;
  const event = readReminderEventReference(input.event);
  if (event && isReminderEventLead(input.lead_minutes)) return { event, lead_minutes: input.lead_minutes };
};

export const taskEventDeadlineIssue = (deadline: TaskEventDeadline): string | undefined =>
  deadline.status === 'following' ? undefined : `${reminderEventIssueText(deadline.status)} Review this task’s due date.`;
