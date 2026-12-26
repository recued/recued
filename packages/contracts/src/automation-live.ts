import type { ActionRank, IncidentRank } from './ai-automation-grid.js';
import type { AutomationCaseCursor } from './ai-automation-playbook.js';

export const LIVE_CASE_GROUPS = {
  attention: 'Needs you', waiting: 'Waiting for a reply', working: 'In progress',
  completed: 'Outcome reached', closed: 'Other closed cases',
} as const;
export type LiveCaseGroup = keyof typeof LIVE_CASE_GROUPS;
export const isLiveCaseGroup = (value: unknown): value is LiveCaseGroup =>
  typeof value === 'string' && Object.hasOwn(LIVE_CASE_GROUPS, value);

export interface LiveCasesRequest {
  automation_id: string;
  group?: LiveCaseGroup;
  cursor?: AutomationCaseCursor;
  review?: boolean;
}
export interface LiveCase extends AutomationCaseCursor {
  follow_up?: ReminderTiming;
  review?: {pending: boolean; reminder_ask_id?: string; reply_pending?: true};
  name?: string;
  reason: string;
  next_at?: number;
  outcome?: string;
  conflict?: { id: string; wanted: string; draft?: string; kept?: boolean };
}
export interface LiveReview {
  versions?:true;
  afternoons?: RuleImpact;
  reminders?: {day:RuleImpact; two_days:RuleImpact};
  /** Retained actions in the review period. Only ranks and outcomes, never arguments. */
  actions: Array<{ case_id: string; at: number; incident?: IncidentRank; rank?: ActionRank;
    ran: boolean; corrected: boolean }>;
  more: boolean;
  conflicts: { eligible: number; insufficient: number; unknown: number; manual: number; examples: string[] };
}
export interface LiveCasesPage {
  automation_id: string;
  since: number;
  counts: Record<LiveCaseGroup, number>;
  outcomes: Array<{ name: string; count: number }>;
  group: LiveCaseGroup;
  cases: LiveCase[];
  next_cursor?: AutomationCaseCursor;
  review?: LiveReview;
}
export interface ExplainMailRequest {
  automation_id: string; slug: string; record_id: string;
}
export interface ExplainMailResult {
  recorded: boolean; reason: string; case_id?: string;
}
export interface BookingAlternativesRequest {
  automation_id: string; case_id: string; conflict_id: string;
  /** Present only on the owner's explicit choice to keep this particular preview. */
  reviewed?: string;
}
export interface BookingAlternatives {
  body: string; kept: boolean; chat_session_id: string;
}

/** D-410 §17.8. One place for an owner's unfinished decisions. */
export interface AttentionCase extends LiveCase {
  automation_id: string;
  automation_name: string;
  playbook: string;
  since: number;
  pending: boolean;
  chat_session_id?: string;
  reminder_ask_id?: string;
  reply_pending?: true;
}
export interface AttentionPage {
  cases: AttentionCase[];
  total: number;
  next_cursor?: {since: number; case_id: string};
}
export interface AttentionRequest { cursor?: {since: number; case_id: string} }

export interface OfferRequest {
  automation_id: string;
  case_id: string;
  conflict_id: string;
  afternoons?: true;
  /** An edit produces a fresh review. Only the second, exact confirmation can send. */
  edit?: {review_id: string; body: string};
  confirm?: {review_id: string; body: string};
}
export interface OfferReview {
  review_id: string;
  recipient: string;
  subject: string;
  body: string;
  footer?: string;
  openings: string[];
  afternoon_option?: boolean;
  sent: boolean;
}

export interface ReminderTiming { id:number; sent_at:number; due_at:number; minutes:number }
export interface ChangeReminderRequest {
  automation_id:string; case_id:string; id:number; due_at:number; minutes:1440|2880;
}
export interface RuleImpact { affected:number; unchanged:number; unknown:number; examples:string[]; corrected:boolean }

/** A paired owner's drafts are inert data. No model prompt, trial message or permission token. */
export interface PlaybookCopy {
  id:string; revision:string; at:number; reusable:boolean;
  draft:import('./playbook-template.js').TemplateDraft;
  base:import('./playbook-template.js').TemplateDraft;
}
export type PlaybookSaveRequest = {id:string;revision:string;remove:true} |
  (Pick<PlaybookCopy,'draft'|'base'|'reusable'> & {id?:string;revision?:string;request_id?:string});
export interface PlaybookShelf {
  /** Only send a create request ID when the server can recognize a retry. */
  create_request_ids?:true;
  copies:PlaybookCopy[];
  /** A save identifies its own copy, independent of sort order and clock changes. */
  saved_id?:string;
}
export interface PlaybookRequest { automation_id:string }
export type PlaybookRules=Pick<import('./ai-automation.js').DishAiAutomation,'playbook'|'booking'|'case_alerts'|'grid'>;
export interface PlaybookVersion {
  id:string;at:number;setup:boolean;rules?:PlaybookRules;
}
export interface VersionGuard { version:string; draft:string|null; consume?:true }
export interface PlaybookHistory {
  automation_id:string; open:number; versions:PlaybookVersion[]; more:boolean;
  draft?:{id:string;base:string;at:number;rule:string};
}
export interface RuleDraftRequest extends PlaybookRequest, VersionGuard { rule:string|null }

export type ShelfRequest = Record<string,never>;

export interface OutcomeRequest extends PlaybookRequest {
  version:string;
  compare?:string;
  days:7|30;
}
export interface OutcomeMeasure {
  value:number|null;
  samples:number;
  cases:string[];
}
export interface OutcomePeriod {
  version:string;
  from:number;
  until:number;
  sampled:string[];
  missing:string[];
  limited:boolean;
  results:Array<{label:string;cases:string[]}>;
  confirmed:OutcomeMeasure;
  waiting:OutcomeMeasure;
  unresolved:OutcomeMeasure;
  intervention:OutcomeMeasure;
  correction:OutcomeMeasure;
  handled:OutcomeMeasure;
  timeToApproval:OutcomeMeasure;
  actionsPerOutcome:OutcomeMeasure;
}
export interface OutcomeComparison {current:OutcomePeriod; prior?:OutcomePeriod; beforeTracking:number}
