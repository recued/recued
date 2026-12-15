import type { MailDraftCreateRequest } from './mail-drafts.js';
import type { WorkingDayCalendar } from './schedule-working-days.js';

export const INTAKE_REPLY_MAIL_PREFIX = 'intake_reply_';
export const isIntakeReplyMailReference = (value: unknown): value is `intake_reply_${string}` =>
  typeof value === 'string' && /^intake_reply_[0-9a-f]{32}$/u.test(value);

export const INTAKE_REPLY_PAGE_SIZE = 40;
export const INTAKE_REPLY_NOTE_MAX = 500;

export const intakeReplyHref = (submissionId?: string): string =>
  '#reception/replies' + (submissionId === undefined ? '' : '/' + encodeURIComponent(submissionId));
export const intakeReplySettingsHref = (endpointId: string): string =>
  intakeReplyHref() + '/settings/' + encodeURIComponent(endpointId);

export interface IntakeReplyPolicy {
  readonly enabled: boolean;
  readonly time_zone: string;
  readonly calendar_id: string | null;
  readonly revision: number;
}

export interface IntakeReplySettings {
  readonly endpoint_id: string;
  readonly form_name: string;
  readonly can_enable: boolean;
  readonly policy: IntakeReplyPolicy;
  readonly calendars: readonly Pick<WorkingDayCalendar, 'calendar_id' | 'name'>[];
}

export interface IntakeReplySummary {
  readonly submission_id: string;
  readonly endpoint_id: string;
  readonly form_name: string;
  readonly received_at: number;
  readonly due_on: string;
  readonly due_at: number;
  readonly time_zone: string;
  readonly overdue: boolean;
  readonly status: 'waiting' | 'sending' | 'replied' | 'handled_elsewhere';
  readonly answered_at?: number;
  readonly note?: string;
}

export interface IntakeReplyListRequest {
  readonly offset?: number;
  readonly overdue_only?: boolean;
}
export interface IntakeReplyPage {
  readonly replies: readonly IntakeReplySummary[];
  readonly next_offset?: number;
}

export type IntakeReplyChange =
  | ({ readonly action: 'set_policy'; readonly endpoint_id: string; readonly expected_revision: number }
    & Omit<IntakeReplyPolicy, 'revision'>)
  | { readonly action: 'prepare_reply'; readonly submission_id: string; readonly sender: string }
  | { readonly action: 'record_elsewhere'; readonly submission_id: string; readonly note?: string };

export interface IntakeReplyChangeResult {
  readonly policy?: IntakeReplyPolicy;
  readonly draft?: MailDraftCreateRequest;
  readonly reply?: IntakeReplySummary;
}
