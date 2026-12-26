import { CASE_STEP_LABELS, caseAlertLabel, isCaseMilestone, type PlaybookTemplate } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { action, picker } from './playbook-template-fields.js';
import { type TemplateDraft, milestones, offersTimes } from './playbook-template-model.js';
import { settingsFor } from './playbook-template-review.js';
import { option, simulateCell } from './flow-preview.js';

const examples: Record<PlaybookTemplate,string> = {
  support: 'When do you close on Saturday?', booking: 'Can I come in next Friday?',
  sales: 'How much for three blue mugs?', per_case: 'Can I make an appointment on Friday?',
  hiring: 'When is my next interview?', tenant: 'The kitchen tap is leaking.',
  invoices: 'Can you confirm the amount due?', outreach: 'I have not heard back yet.', errands: 'My subscription renews next week.',
};
export const exampleForm = (draft: TemplateDraft) => {
  const kind = draft.kind;
  const options = [
    ...(offersTimes(kind) ? [option('booking_confirmed','They choose an available time'), option('another','They want a different time'),
      ...(draft.alternatives ? [option('unavailable','The chosen slot is taken')] : []),
      option('weekend','They ask for Saturday')] : []),
    option('approve','I approve the reply'), option('decline','I decline the action'),
    ...milestones(kind).filter(on => on !== 'booking_confirmed').map(on => option(on, CASE_STEP_LABELS[on])),
  ];
  return `<section class="pt-panel pt-fields"><h2>Try a situation</h2>
    <p>Only a local example. No message, booking, reminder or AI call will be made.</p>
    <label>Sample message<textarea name="example" rows="2">${e(examples[kind])}</textarea></label>
    ${picker('situation','Assume this happens', options.join(''))}
    <p>Choose the result yourself. The example uses the draft rules. It cannot check real availability or predict a reply.</p>
    <div class="af-row">${action('example','Show example path', true)}${action('close','Cancel')}</div></section>`;
};
export const exampleResult = (d: TemplateDraft, scenario: string, text: string) => {
  const job = d.kind !== 'per_case' ? d.kind : scenario === 'resolved' ? 'support' : scenario === 'lead' ? 'sales'
    : /booking|another|weekend|unavailable/.test(scenario) || /book|appointment|available time/i.test(text) ? 'booking'
    : /quote|price|cost/i.test(text) ? 'sales' : 'support';
  const weekend = scenario === 'weekend' && (d.weekdays || d.days?.every(n => n < 6));
  const decision = simulateCell(settingsFor(d), 'normal', 4, true);
  const refused = decision.action === 'refuse' && (scenario === 'approve' || scenario === 'decline' || scenario === 'booking_confirmed');
  const result = d.draft_only ? 'Keep a private reply draft in the case’s Chat. Stop here.'
    : weekend ? 'Only weekdays are offered. Look for a different time.'
    : refused ? 'Your rule blocks this reply. Nothing would go out.'
    : scenario === 'decline' ? 'You decline. The action stops and the case comes back to you.'
    : scenario === 'approve' ? 'You review the reply. Sending needs your approval and the final checks.'
    : scenario === 'unavailable' ? 'If two other times are free on the same day, prepare a draft for review. Nothing is booked or sent.'
    : scenario === 'another' || scenario === 'weekend' ? 'Check available times again. No appointment is booked.'
    : isCaseMilestone(scenario) ? CASE_STEP_LABELS[scenario] + '.' : '';
  const lines = [text ? 'Sample · ' + text : '', result];
  if (scenario === 'booking_confirmed' && !refused) {
    lines.push('You approve the booking and the booking app confirms it.');
    if (d.first) lines.push('Someone with no prior booking on this desk always needs your approval.');
  }
  const alert = d.alerts.find(rule => rule.on === scenario);
  if (alert && !refused) lines.push('Notify me · ' + caseAlertLabel(alert));
  if (d.link?.on === scenario && !refused) lines.push('The connected automation can start under its own rules.');
  return { lines: lines.filter(Boolean), job, outcome: refused ? 'blocked' : weekend ? 'weekend' : scenario };
};
