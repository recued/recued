import type { AutomationTiming, AutomationRef } from './automation-request.js';
import type { ChatCalendarRefInput } from './chat-calendar-refs.js';

export type InvoiceSelection = { kind: 'invoices' } & (
  | { action: 'report'; timing: AutomationTiming }
  | { action: 'remind_once'; ref: string; desk: string; from: string }
  | { action: 'watch'; timing: AutomationTiming; refs: string[]; alert_after_days?: number }
  | { action: 'reminders'; refs: string[]; future: boolean; through: string; desk: string; from: string }
);
export type MonitorSelection =
  | InvoiceSelection
  | { kind:'protection'; event:ChatCalendarRefInput; desk:string; repeat:'once'|'weekly'; duration:number }
  | { kind: 'meeting'; event: ChatCalendarRefInput; minutes: number }
  | { kind: 'project'; project_id: string; backlog: 'exclude' | 'include' }
  | { kind: 'commitments'; timing: AutomationTiming; watches?: AutomationRef[] };
export type MonitorCommand =
  /** An owner can change the occurrence of a Chat draft, never a running check. */
  | { action: 'change_meeting'; selection: Extract<MonitorSelection,{kind:'meeting'}>; time_zone: string;
      start_id: string; start_revision: number; replaces?: AutomationRef }
  | { action: 'review'; selection: MonitorSelection; time_zone: string; start_id?: string; start_revision?: number; replaces?: AutomationRef;
      preview?: { checked_at:number; proof:string } }
  | (AutomationRef & { action: 'refresh' | 'activate' | 'pause' | 'resume' | 'stop' | 'acknowledge' | 'send_once' });
export interface MonitorNotice {
  id: string;
  at: number;
  headline: string;
  items: string[];
  issue?: boolean;
  seen?: boolean;
  link?: string;
}
export interface AutomationMonitor extends AutomationRef {
  kind: MonitorSelection['kind'];
  state: 'review' | 'active' | 'paused' | 'held' | 'ended' | 'stopped';
  title: string;
  time_zone: string;
  steps: string[];
  next_at?: number;
  activated_at?: number;
  expires_at?: number;
  session_id?: string;
  message_id?: string;
  can_activate?: boolean;
  /** Available only while this owner can read the original source for this pending review. */
  can_rehearse?: true;
  /** Current delay when reopening a pending meeting review in Chat. */
  meeting_minutes?: number;
  notices: MonitorNotice[];
  approvals?: true;
  /** Requires an explicit send_once for this revision. Never scheduled. */
  one_reminder?: 'review' | 'sent' | 'unknown' | 'not_sent';
}
export interface MonitorStatus {
  available: MonitorSelection['kind'][];
  entries: AutomationMonitor[];
  can_change_meeting?: true;
  can_include_watches?: true;
  can_remind_once?: true;
  can_preview_overdue?: true;
  routines?: Array<{id:string;label:string}>;
  invoice_senders?: Array<{ desk:string; from:string; label:string }>;
}
