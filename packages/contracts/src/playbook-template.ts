import { isChatModelSourceId } from './chat.js';
import { validBookingDays, isAiAutomationBookingApp, isAiAutomationBookingNoticeHours, type AiAutomationBookingNoticeHours } from './ai-automation-booking.js';
import { isAiAutomationGrid, type AiAutomationGrid } from './ai-automation-grid.js';
import { isAiAutomationInbox, isSalesLeadVariable, type AiAutomationInbox, type SalesLeadVariable } from './ai-automation.js';
import { isHiringTracker, type HiringTracker } from './ai-automation-hiring.js';
import { isCaseAlerts, isCaseMilestone, type CaseAlert } from './automation-case-steps.js';
import type { BookingFreeTimeReader } from './booking-op-terms.js';
import type { ChatModelSourceId } from './chat.js';
import type { CaseMilestone } from './automation-case-steps.js';

/** Only choices that Reply Desk can start on a verified inbox. */
export const PLAYBOOK_TEMPLATES = {
  support: 'Draft replies', sales: 'Prepare quotes', booking: 'Offer appointments',
  per_case: 'Sort incoming requests', hiring: 'Help candidates', tenant: 'Handle tenant requests',
  outreach: 'Follow up on sent mail', invoices: 'Remind customers about invoices', errands: 'Track my errands',
} as const;
export type PlaybookTemplate = keyof typeof PLAYBOOK_TEMPLATES;
export const isPlaybookTemplate = (key: unknown): key is PlaybookTemplate =>
  typeof key === 'string' && Object.hasOwn(PLAYBOOK_TEMPLATES, key);
export interface TemplateRequest { description: string; model: ChatModelSourceId }
export interface TemplateSuggestion {
  kind: PlaybookTemplate;
  weekdays?: true;
  days?: number[];
  afternoons?: true;
  draft_only?: true;
  alert?: CaseMilestone;
}

export interface TemplateDraft {
  kind: PlaybookTemplate;
  name: string;
  inbox?: AiAutomationInbox;
  model?: ChatModelSourceId;
  note?: string;
  app?: BookingFreeTimeReader;
  event?: string;
  tracker?: HiringTracker;
  weekdays: boolean;
  days?: number[];
  afternoons?:boolean;
  draft_only?: true;
  first: boolean;
  alternatives: boolean;
  notice: AiAutomationBookingNoticeHours;
  required: SalesLeadVariable[];
  voice: 'business' | 'owner';
  grid: AiAutomationGrid;
  alerts: CaseAlert[];
  link?: { on: CaseMilestone; target: string };
}

export const templateMilestones = (kind: PlaybookTemplate): CaseMilestone[] => {
  const names: CaseMilestone[] = [];
  if (kind==='per_case' || kind==='booking') names.push('booking_confirmed','booking_moved','booking_cancelled','before_booking');
  if (kind==='per_case' || kind==='sales') names.push('lead');
  if (kind === 'tenant') names.push('repair_reported');
  if (kind === 'support' || kind === 'per_case') names.push('resolved');
  names.push('no_reply', 'handed_over');
  return names;
};
export const validTemplateDraft = (raw: unknown): raw is TemplateDraft => {
  if (!raw || typeof raw !== 'object') return false;
  const p = raw as Partial<TemplateDraft>;
  const fields=['kind','name','inbox','model','note','app','event','tracker','weekdays','days','afternoons','draft_only','first','alternatives','notice','required','voice','grid','alerts','link'];
  return Object.keys(p).every(key=>fields.includes(key)) && isPlaybookTemplate(p.kind) && typeof p.name === 'string' && !!p.name.trim() && p.name.length <= 80
    && (!p.inbox || isAiAutomationInbox(p.inbox)) && (!p.model || isChatModelSourceId(p.model))
    && (!p.note || typeof p.note === 'string') && (!p.app || isAiAutomationBookingApp(p.app))
    && (!p.event || typeof p.event === 'string') && (!p.tracker || isHiringTracker(p.tracker))
    && (p.draft_only === undefined || (p.draft_only === true && p.kind === 'support' && !p.link && !p.alerts?.length))
    && (p.days === undefined || (validBookingDays(p.days) && (!p.weekdays || p.days.every(n => n <= 5))))
    && (p.afternoons===undefined || typeof p.afternoons==='boolean') && typeof p.weekdays === 'boolean' && typeof p.first === 'boolean' && (p.alternatives === undefined || typeof p.alternatives === 'boolean') && isAiAutomationBookingNoticeHours(p.notice)
    && Array.isArray(p.required) && !!p.required.length && p.required.every(isSalesLeadVariable)
    && (p.voice === 'business' || p.voice === 'owner') && isAiAutomationGrid(p.grid)
    && isCaseAlerts(p.alerts) && p.alerts.every(a => templateMilestones(p.kind!).includes(a.on))
    && (!p.link || (isCaseMilestone(p.link.on) && typeof p.link.target === 'string' && templateMilestones(p.kind).includes(p.link.on)));
};
