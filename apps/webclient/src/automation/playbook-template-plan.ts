import { bookingDaysLabel } from '@recued/contracts';
import {
  BOOKING_APP_NAMES, CASE_STEP_LABELS, HIRING_TRACKERS, caseAlertLabel, gridPresetWords,
  type CaseAlert, type PlaybookTemplate,
} from '@recued/contracts';
import { type FlowStep } from './flow-model.js';
import { type TemplateDraft, type Group, changedGroup, gridChanges, offersTimes, purposes, quotes } from './playbook-template-model.js';
import { places, type Inventory } from './playbook-template-review.js';
import { boxLabel } from './email-automation-setup.js';

export interface TemplateStep extends FlowStep { group?: Group; sample?: string; paths?: TemplateStep[] }

const safeguards: Partial<Record<PlaybookTemplate, string>> = {
  support: 'A refund needs a separate decision.',
  sales: 'A discount outside your terms still needs your approval.',
  booking: 'Check the live slot again. Cancelling always needs approval.',
  per_case: 'The checks for each chosen playbook still apply.',
  hiring: 'Procedure only. A stage change or offer acceptance always needs approval.',
  tenant: 'Only a verified tenant is matched. You decide whom to send.',
  outreach: 'A stop request ends follow-ups. The stop list still applies.',
  invoices: 'When a customer disputes an invoice or says they paid, hand it back to you.',
  errands: 'You decide whether to keep or cancel. Recued cannot pay for you.',
};
const fixed = (title: string, text: string, sample?: string): TemplateStep => ({
  title, text, tag: 'Protected', facts: ['This check cannot be removed from the playbook.'], ...(sample && { sample }),
});

export const alertText = (alerts: readonly CaseAlert[]) => alerts.map(caseAlertLabel).join(' · ');

export const templatePlan = (d: TemplateDraft, base: TemplateDraft, data?: Inventory) => {
  const { box, model, note, event, other } = places(d, data);
  const step = (group: Group, title: string, text: string, paths?: TemplateStep[]): TemplateStep => ({
    group, title, text, tag: changedGroup(d, base, group) ? 'Changed' : 'Edit', ...(paths && { paths }),
  });
  const source = [
    model?.label ?? 'Choose an AI model',
    ...(d.kind === 'support' || quotes(d.kind) ? [note?.title ?? 'Choose a shared note'] : []),
    ...(offersTimes(d.kind) ? [d.app && event ? BOOKING_APP_NAMES[d.app] + ' · ' + event.name : 'Choose a booking app'] : []),
    ...(d.kind === 'hiring' ? [d.tracker ? HIRING_TRACKERS[d.tracker] : 'Choose a hiring tracker'] : []),
  ];
  const steps: TemplateStep[] = [
    step('start', 'A new email arrives', box ? boxLabel(box) : 'Choose the inbox for this automation.'),
    step('check', 'Check the message', source.join(' · ')),
  ];
  const job = {
    support: 'Prepare an answer', booking: 'Find and offer free times', sales: 'Check the price and lead details',
    per_case: 'Choose the right playbook', hiring: 'Look up the sender', tenant: 'Match the tenant',
    outreach: 'Watch for an answer', invoices: 'Check the invoice', errands: 'Read the commitment',
  }[d.kind];
  const jobText = [
    ...(offersTimes(d.kind) ? [d.days ? bookingDaysLabel({ allowed_days: d.days }) + '.' : d.weekdays ? 'Monday to Friday only.' : 'Any day with an opening.', `Flag late changes within ${d.notice} hours.`, ...(d.afternoons ? ['Afternoons only, from noon to before 5 pm.'] : []), ...(d.alternatives ? ['Draft alternatives if a slot is taken.'] : [])] : []),
    ...(quotes(d.kind) ? [`A lead needs ${d.required.join(', ')}.`] : []),
  ].join(' ') || purposes[d.kind];
  const paths: TemplateStep[] = d.kind === 'per_case' ? [
    { title: 'A question', text: 'Draft an answer from the shared note.', sample: 'support' },
    { title: 'A price request', text: 'Prepare a quote.', sample: 'sales' },
    { title: 'An appointment', text: 'Check the booking app.', sample: 'booking' },
    { title: 'No reply needed', text: 'Leave the message alone.', sample: 'ignore', tone: 'stop' },
  ] : [];
  steps.push(offersTimes(d.kind) || quotes(d.kind) ? step('job', job, jobText, paths.length ? paths : undefined)
    : { title: job, text: jobText, ...(d.kind === 'support' ? { group: 'check' as const, tag: 'Edit' } : {}) });
  steps.push(step('reply', 'Prepare a reply', d.voice === 'business' ? 'Speak for my business.' : 'Speak for me.'));
  if (d.draft_only) {
    steps.push(step('permission', 'Save a draft in Chat', 'Only new email. This rule cannot send, turn on Auto or start another automation.'));
    return { title: d.name, steps, warnings: [], note: 'Draft' };
  }
  steps.push(step('permission', 'Review before acting', [
    gridPresetWords(d.grid.preset) + ' rules. Auto starts off.',
    ...(d.first ? ['Always ask for a first booking.'] : []),
  ].join(' '), [
    fixed('Keep these checks', safeguards[d.kind]!),
    { title: 'I approve', text: 'Continue if the final checks pass.', sample: 'approve' },
    { title: 'I decline', text: 'Stop the action and hand the case to me.', tone: 'stop', sample: 'decline' },
  ]));
  if (offersTimes(d.kind)) steps.push({
    sample: 'wait', title: 'Wait for the customer', text: 'A reply offering times does not book an appointment.',
    paths: [
      fixed('They pick a time', 'Check the slot and ask before booking. Only a confirmed booking counts.', 'booking_confirmed'),
      ...(d.alternatives ? [{ title: 'The slot is taken', text: 'Prepare two other times on the same day for your review, if available.', sample: 'unavailable' }] : []),
      { title: 'They want another time', text: 'Check new times and prepare another reply.', sample: 'another' },
      { title: 'They do not reply', text: 'Leave the appointment unbooked.', sample: 'no_reply' },
    ],
  });
  const follow: TemplateStep[] = d.alerts.map(alert => ({ title: caseAlertLabel(alert), text: 'Notify me through my usual channels.', sample: alert.on, group: 'follow' }));
  if (d.link) follow.push({ title: CASE_STEP_LABELS[d.link.on], text: `Start ${other?.name || other?.recipe_id || 'the linked automation'}.`,
    group: 'follow', sample: d.link.on });
  steps.push(step('follow', follow.length ? 'Follow-up steps' : 'Add a step', follow.length
    ? 'Only the matching event starts each step.' : 'Notify me, set a reminder or start another automation.', follow.length ? follow : undefined));
  return { title: d.name, steps, warnings: [], note: 'Draft' };
};

export const differences = (draft: TemplateDraft, base: TemplateDraft, data?: Inventory) => {
  const changes = [];
  const old = templatePlan(base, base, data);
  for (const after of templatePlan(draft, base, data).steps) {
    const group = after.group;
    if (!group || !changedGroup(draft, base, group)) continue;
    const before = old.steps.find(row => row.title === after.title || row.group === group);
    if (group === 'start' && draft.name !== base.name) changes.push(`Name · ${base.name} → ${draft.name}`);
    if (after.text !== before?.text && group !== 'follow') {
      changes.push(`${after.title} · ${before?.text ?? ''} → ${after.text}`);
    }
    if (group === 'permission' && JSON.stringify(draft.grid) !== JSON.stringify(base.grid)) {
      changes.push(...gridChanges(base.grid, draft.grid));
    }
    if (group === 'follow') {
      const labels = (s?: TemplateStep) => s?.paths?.map(p => p.title + ' · ' + p.text).join(' / ') || 'None';
      changes.push(`Follow-up steps · ${labels(before)} → ${labels(after)}`);
    }
  }
  return [...new Set(changes)];
};

export const sampleSteps = (steps: TemplateStep[], scenario: string, job: string) => {
  const path: TemplateStep[] = [];
  for (const step of steps) {
    if (scenario === 'weekend' && step.group === 'reply') break;
    if (scenario === 'handed_over' && (step.group === 'reply' || step.group === 'permission')) continue;
    if (scenario === 'blocked' && step.group === 'permission') { path.push(step); break; }
    const selection = step.group === 'job' ? job
      : step.group === 'permission' ? (scenario === 'decline' ? 'decline' : 'approve') : scenario;
    const branches = step.paths?.filter(p => p.sample === selection) ?? [];
    if (step.group === 'follow' && !branches.length) continue;
    if (step.sample === 'wait' && (job !== 'booking' || scenario === 'handed_over')) continue;
    path.push(step, ...branches);
    if (branches.some(p => p.tone === 'stop') || (scenario === 'approve' && step.group === 'permission')) break;
  }
  return path;
};
