import {
  PLAYBOOK_TEMPLATES, aiAutomationPlaybookPickOf, gridPresetWords, timedMilestone,
  templateMilestones as milestones, type TemplateDraft,
  type AiAutomationGrid, type DishAiAutomation, type PlaybookTemplate, type TemplateSuggestion,
} from '@recued/contracts';
export {templateMilestones as milestones,type TemplateDraft} from '@recued/contracts';
import { serializeShellRoute } from '../shell/route.js';
import { gridDiff } from './flow-preview.js';

export const templatesHref = (mode?: string, key?: string) => serializeShellRoute('automation', 'new', 'templates', mode, key);
export const templatesTarget = (segments: readonly string[]) =>
  segments[0] === 'new' && segments[1] === 'templates' && segments.length <= 4
    ? { mode: segments[2] ?? 'library', key: segments[3] ?? '' } : undefined;

export const purposes: Record<PlaybookTemplate, string> = {
  support: 'Answer questions using a note you trust. Review the draft before it goes out.',
  sales: 'Check prices and quantities, prepare a quote and spot a possible lead.',
  booking: 'Check availability, offer real times and ask before booking.',
  per_case: 'Choose between a support request, a quote or a booking for each conversation.',
  hiring: 'Look up a candidate by email and help with the next step in their application.',
  tenant: 'Match tenants in Rental Book and bring repair requests to you.',
  outreach: 'Watch for an answer on mail you mark for follow-up.',
  invoices: 'Check unpaid invoices in Invoice Book and prepare reminders for your review.',
  errands: 'Track the commitments you choose and ask you what to do next.',
};

export const offersTimes = (kind: PlaybookTemplate) => kind === 'booking' || kind === 'per_case';
export const quotes = (kind: PlaybookTemplate) => kind === 'sales' || kind === 'per_case';
export const needsNote = (kind: PlaybookTemplate) => kind === 'support' || quotes(kind);
export const baseDraft = (kind: PlaybookTemplate): TemplateDraft => ({
  kind, name: PLAYBOOK_TEMPLATES[kind], weekdays: false, first: false, alternatives: false, notice: 24, required: ['need','scope'],
  voice: 'business', grid: { preset: 'balanced' }, alerts: [],
});
export const suggestedDraft = ({ kind, weekdays, alert, days, afternoons, draft_only }: TemplateSuggestion): TemplateDraft => ({
  ...baseDraft(kind), weekdays: offersTimes(kind) && !!weekdays,
  ...(offersTimes(kind) && days && {days: [...days].sort((a,b) => a-b)}),
  ...(offersTimes(kind) && afternoons && {afternoons:true}),
  ...(draft_only && kind === 'support' && {draft_only:true}),
  alerts: !draft_only && alert && milestones(kind).includes(alert) ? [{ on: alert,
    ...(timedMilestone(alert) ? { minutes: alert === 'no_reply' ? 2880 : 60 } : {}) }] : [],
});

/** A reusable template has no connection, note, recipient, linked destination or previously granted Auto setting. */
export const portable = (draft: TemplateDraft): TemplateDraft => ({
  ...baseDraft(draft.kind), ...(draft.draft_only && {draft_only:true}), name: draft.name, weekdays: draft.weekdays, ...(draft.days && { days: [...draft.days] }), ...(draft.afternoons && {afternoons:true}), first: draft.first, alternatives: draft.alternatives,
  notice: draft.notice, required: [...draft.required], voice: draft.voice,
  grid: draft.grid, alerts: draft.alerts.map(alert => ({ ...alert })),
});
export const fromAutomation = (ai: DishAiAutomation): TemplateDraft => {
  const kind = ai.hiring ? 'hiring' : ai.tenant_requests ? 'tenant' : ai.reminds_invoices ? 'invoices'
    : ai.handles_errands ? 'errands' : ai.follows_up ? 'outreach' : aiAutomationPlaybookPickOf(ai);
  const source = baseDraft(kind);
  return { ...source, ...(ai.draft_only && {draft_only:true}), grid: ai.grid, voice: ai.voice?.speaks_for ?? source.voice,
    ...(offersTimes(kind) && { weekdays: !!ai.booking?.weekdays_only, ...(ai.booking?.allowed_days && { days: [...ai.booking.allowed_days] }), ...(ai.booking?.afternoons_only && {afternoons:true}), first: !!ai.booking?.ask_first_booking, alternatives: !!ai.booking?.prepare_alternatives,
      notice: ai.booking?.notice_hours ?? 24 }),
    ...(quotes(kind) && ai.sales?.required && { required: [...ai.sales.required] }),
    alerts: (ai.case_alerts ?? []).filter(rule => milestones(kind).includes(rule.on)),
  };
};

export const groupFields = {
  start: ['name','inbox'], check: ['model','note','app','event','tracker'], job: ['weekdays','days','afternoons','notice','alternatives','required'],
  reply: ['voice'], permission: ['grid','first','draft_only'], follow: ['alerts','link'],
} as const;
export type Group = keyof typeof groupFields;
export const changedGroup = (value: TemplateDraft, base: TemplateDraft, group: Group): boolean =>
  groupFields[group].some(field => JSON.stringify(value[field]) !== JSON.stringify(base[field]));
export const resetGroup = (draft: TemplateDraft, base: TemplateDraft, group: Group): TemplateDraft => ({
  ...draft, ...Object.fromEntries(groupFields[group].map(field => [field, base[field]])),
});
export const gridChanges = (before: AiAutomationGrid, after: AiAutomationGrid) => [
  `${gridPresetWords(before.preset)} → ${gridPresetWords(after.preset)}`, ...gridDiff(before, after),
];
