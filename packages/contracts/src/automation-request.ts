import type { AutomationReadProof, AutomationRefusal, AutomationTaskEvidence, AutomationTaskScope } from './automation-capability.js';

/** A day is always YYYY-MM-DD in the reviewed IANA zone. Weekdays use ISO 1–7. */
export type AutomationTiming =
  | { kind: 'once'; date: string; time: string }
  | { kind: 'daily'; time: string; through?: string; skip_dates?: string[] }
  | { kind: 'weekly'; weekday: number; time: string; through?: string; skip_dates?: string[] };

/** Only a draft can leave a question unanswered. A timer always needs a full AutomationTiming. */
export interface AutomationTimeChoice {
  kind?: AutomationTiming['kind'];
  date?: string;
  weekday?: number;
  time?: string;
  through?: string;
  skip_dates?: string[];
  choose_dates?: true;
}

export type AutomationEarlierDraft = { start_id: string; revision?: number } | { review: AutomationRef };
export type AutomationDraftChange =
  | { field: 'schedule'; schedule: AutomationTimeChoice }
  | { field: 'scope'; scope: AutomationTaskScope }
  | { field: 'combine'; previous: AutomationEarlierDraft }
  | { field: 'separate' };
export type AutomationRefinement = AutomationRef & { time_zone: string } & AutomationDraftChange;

// A preview can fill in an omitted hour. It cannot silently remove
// or change a last day already shown in Chat.
export function changesChatEnd(start: AutomationStart | undefined, next: {kind?:string;through?:string}) {
  if (start?.kind !== 'request') return false;
  const before = start.timing ?? start.incomplete;
  return !!before && before.kind !== 'once' && !!before.through &&
    (next.kind === 'once' || next.through !== before.through);
}

/** Apply only the fields supplied in a correction. Never turn one check into
 * a repeat, or remove an end date, just because a time changed. */
export function combineAutomationTime(before: AutomationTimeChoice, change: AutomationTimeChoice): AutomationTimeChoice {
  const next = { ...before, ...change };
  if (next.kind === 'once') {
    delete next.weekday;
    delete next.through;
    delete next.skip_dates;
    delete next.choose_dates;
  } else {
    if (next.kind) delete next.date;
    if (next.kind === 'daily') delete next.weekday;
  }
  return next;
}

export interface AutomationRequest {
  scope: AutomationTaskScope;
  timing: AutomationTiming;
  time_zone: string;
  destination: 'today';
}

export interface AutomationPreviewInput {
  submission_id: string;
  request: AutomationRequest;
  start_id?: string;
  start_revision?: number;
  /** The owner explicitly checked an earlier Chat schedule or changed its last day in Edit. */
  confirm_schedule?: true;
  /** Explicitly replace a completed local selection with a new local query for review. */
  fresh_from_result?: true;
  /** Replaces an unanswered review only. It never edits an active job. */
  replaces?: AutomationRef;
  /** Paired owner explicitly chose a new Chat proposal over an earlier draft in this thread. */
  previous_chat?: AutomationEarlierDraft;
}

export interface AutomationRef { id: string; revision: number }
/** The owner selects just the saved check and day. The server supplies the rest. */
export interface AutomationSavedPreview {
  saved_report: AutomationRef;
  date: string;
  submission_id: string;
  start_id?: string;
}
export interface AutomationReview extends AutomationRef {
  saved_report?: AutomationRef;
  status: 'review';
  request: AutomationRequest;
  proof: AutomationReadProof;
  expires_at: number;
  next_at: number;
  can_activate: boolean;
  needs_schedule_review?: true;
  /** Comparison only. Never carry old task IDs or names into a new review. */
  previous?: { timing?: AutomationTiming; incomplete?: AutomationTimeChoice; zone: string; list?: AutomationTaskScope['kind']; different_list: boolean };
  session_id?: string;
  message_id?: string;
}
export interface AutomationReceipt {
  job_id: string;
  proposal_id: string;
  proposal_revision: number;
  activated_at: number;
  first_at: number;
}
export interface AutomationPrivateResult {
  id: string;
  due_at: number;
  checked_at: number;
  tasks: AutomationTaskEvidence[];
  issue?: string;
  seen?: boolean;
}
export interface AutomationWatch extends AutomationRef {
  /** Controls remain available when the original source can no longer be shown. */
  restricted?: true;
  status: 'active' | 'paused' | 'held' | 'ended' | 'stopped';
  request: AutomationRequest;
  source: string;
  titles: string[];
  receipt: AutomationReceipt;
  session_id?: string;
  message_id?: string;
  next_at?: number;
  last?: AutomationPrivateResult;
}
export type AutomationPreview = AutomationReview | AutomationRefusal | { status: 'existing'; job: AutomationWatch };
export type AutomationControl = AutomationRef & { action: 'pause' | 'resume' | 'stop' | 'acknowledge' };
export interface AutomationReplyChoice {
  start_id: string;
  timing: Extract<AutomationTiming, { kind: 'once' }>;
  time_zone: string;
  recipient: string;
}
/** Only the paired owner can request a sample. Invoice recipients and balances
 * always come from the book, never from the request. */
export type AutomationRehearsalInput =
  | { kind:'overdue_reminders'; choice:{ desk:string; from:string; time_zone:string; start_id?:string } }
  | { kind: 'monitor'; review: AutomationRef }
  | { kind: 'reply'; choice: AutomationReplyChoice };
export interface AutomationRehearsalResult {
  checked_at: number;
  time_zone: string;
  heading: string;
  items: string[];
  detail: string;
  /** Ephemeral snapshot. Each proof opens one review and cannot approve it. */
  payments?: {
    ready: Array<{ ref:string; summary:string; from:string; to:string; subject:string; body:string; proof:string }>;
    excluded: Array<{ ref:string; reason:string }>;
  };
}

export interface AutomationReplyReview {
  mailbox: string;
  subject: string;
  sent_at: number;
  recipients: string[];
  existing?: { id: string; at: number; automated: boolean };
}
/** The owner chooses invoice numbers and a mailbox only in private review. */
export type InvoiceReminderCoverage =
  | { include: 'future' }
  | { include: 'fixed' | 'both'; count?: number };

/** Limits from a watch request. None selects an invoice or authorizes mail. */
export type InvoiceWatchLimit =
  | { kind:'unpaid'; alert_after_days:number }
  | { kind:'daily_until'; through:string; time?:string }
  | { kind:'new_overdue'; through:string };

export interface AutomationStart {
  id: string;
  session_id: string;
  message_id: string;
  kind: 'result' | 'request';
  /** Pending task and meeting drafts start at revision one. Only the owner can change them. */
  revision?: number;
  incomplete?: AutomationTimeChoice;
  selection_needed?: true;
  needs_schedule_review?: true;
  saved_report?: { date?: string };
  /** Verified label for the paired task picker. Never included in the Chat transcript. */
  selected_source?: string;
  reply_to?: string;
  separate?: true;
  previous?: AutomationReview['previous'];
  scope?: AutomationTaskScope;
  timing?: AutomationTiming;
  titles: string[];
  reply?: AutomationReplyReview;
  monitor?: {
    kind: import('./automation-monitor.js').MonitorSelection['kind'];
    one_reminder?: true;
    overdue_once?: true;
    reminders?: InvoiceReminderCoverage;
    invoice_limit?: InvoiceWatchLimit;
    event?: import('./chat-calendar-refs.js').ChatCalendarRefInput;
    minutes?: number;
  };
}
export interface AutomationStatus {
  github?: import('./github-conversations.js').GithubSummary;
  growth?: import('./automation-growth.js').GrowthSummary;
  version: 3;
  zone: string;
  now: number;
  can_preview: boolean;
  guided_tasks?: true;
  saved_reports?: true;
  /** The paired server can inspect a pending monitor or draft-only reply watch. */
  can_rehearse?: true;
  /** Only for choosing individual tasks. Connected lists can be filtered. */
  connected_task_lists?: Array<{id:string;label:string}>;
  starts: AutomationStart[];
  monitors?: import('./automation-monitor.js').MonitorStatus;
  reviews: AutomationReview[];
  jobs: AutomationWatch[];
  suggestions?: { enabled: boolean; suppressed: boolean; offers: string[]; invoices?: boolean };
}
export type AutomationSuggestionChoice =
  | { action: 'enable' | 'disable' | 'reset' | 'include_invoices' | 'exclude_invoices' }
  | { action: 'dismiss' | 'suppress' | 'forget'; start_id: string };
export interface AutomationHistoryEstimate {
  from: number;
  through: number;
  eligible: number;
  excluded: number;
  unknown: number;
  limited: boolean;
  /** Latest matching private check in the previous calendar week, if one was recorded. */
  last_week?: { at: number; tasks: AutomationTaskEvidence[]; issue?: string };
  examples: Array<{ job_id: string; at: number; outcome: 'eligible' | 'excluded' | 'unknown' }>;
}
