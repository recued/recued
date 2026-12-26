import {
  bookingDaysLabel, BOOKING_APP_NAMES, CASE_STEP_LABELS, EMAIL_AUTOMATION_RECIPE_ID, HIRING_TRACKERS,
  AI_AUTOMATION_ALIAS_NOTE, aiAutomationAiLine, caseAlertLabel, emailAutomationForInbox, gridPresetWords,
  newDishAiAutomation, parseDishAiAutomation, timedMilestone, type Dish, type DishAiAutomation,
} from '@recued/contracts';
import { runLinkPattern } from '@recued/warehouse-events';
import { boxLabel, emailSetupChoices, type EmailSetupOptions } from './email-automation-setup.js';
import type { FlowCall } from './flow-model.js';
import { needsNote, offersTimes, purposes, quotes, type TemplateDraft } from './playbook-template-model.js';
import { gridDiff } from './flow-preview.js';

export type Inventory = Awaited<ReturnType<typeof emailSetupChoices>>;
export const inventory = (setup: EmailSetupOptions, d: TemplateDraft) =>
  emailSetupChoices(setup, d.kind === 'per_case' ? 'per_case' : d.kind === 'booking' ? 'booking' : 'support', d.app);
export const targets = (data: Inventory) => data.dishes.filter(d =>
  d.enabled && d.recipe_id !== EMAIL_AUTOMATION_RECIPE_ID && !d.ai_automation?.inbox && !d.ai_automation?.paused);
export const places = (d: TemplateDraft, data?: Inventory) => {
  const box = data?.inboxes.find(box => box.name === d.inbox?.slug && box.receive_incarnation === d.inbox.receive_incarnation);
  const model = data?.models.find(model => model.id === d.model);
  const note = data?.notes.find(note => note.memory_id === d.note);
  const event = data?.events && 'types' in data.events && data.events.app === d.app
    ? data.events.types.find(event => event.id === d.event) : undefined;
  const other = d.link && data && targets(data).find(dish => dish.dish_id === d.link?.target);
  const overlap = d.inbox && data && emailAutomationForInbox(data.dishes, d.inbox);
  return { box, model, note, event, other, overlap };
};

export const missing = (d: TemplateDraft, data?: Inventory) => {
  const { box, model, note, event, other, overlap } = places(d, data);
  const issues: { field: string; text: string }[] = [];
  const add = (field: string, text: string) => issues.push({ field, text });
  if (!data?.installed) add('install','Install Reply Desk.');
  if (!d.name.trim()) add('name','Give your automation a name.');
  if (!box) add('box','Choose a connected inbox.');
  if (overlap) add('box','An automation already covers that inbox. Choose another one.');
  if (!model) add('model','Choose where the AI runs.');
  if (d.days && data?.automation_limits?.booking_days !== true)
    add('weekdays','This server cannot limit bookings to those days. Handle bookings by hand or update the paired server.');
  if (d.draft_only && data?.automation_limits?.draft_only !== true)
    add('draft_only','This server cannot keep every reply as a draft. Write replies by hand or update the paired server.');
  if (needsNote(d.kind) && !note) add('note','Choose a note to share.');
  if (offersTimes(d.kind) && !event) add(d.app ? 'event' : 'app',d.app ? 'Choose an appointment type.' : 'Choose a booking app and appointment type.');
  if (d.kind === 'hiring' && !d.tracker) add('tracker','Choose a hiring tracker.');
  if (d.draft_only && (d.kind !== 'support' || d.link || d.alerts.length)) add('draft_only','Draft-only support cannot start other work.');
  if (d.link && !other) add('target','Review the connected automation.');
  if (d.link && timedMilestone(d.link.on) && !d.alerts.some(a => a.on === d.link?.on))
    add('target','Set the reminder time or remove the linked automation.');
  return issues;
};

export const settingsFor = (d: TemplateDraft): DishAiAutomation => ({
  ...newDishAiAutomation(), ...(d.draft_only && {draft_only: true}), grid: d.grid, voice: { speaks_for: d.voice },
  playbook: offersTimes(d.kind) || d.kind === 'sales' ? d.kind as 'booking' | 'per_case' | 'sales' : 'support',
  ...(d.inbox && { inbox: d.inbox }), ...(d.model && { model_source_id: d.model }),
  ...(needsNote(d.kind) && d.note && { knowledge: { memory_ids: [d.note] } }),
  ...(offersTimes(d.kind) && d.app && d.event && { booking: { app: d.app, event_type: d.event,
    ...(d.days && { allowed_days: d.days }),
    ...(d.afternoons && { afternoons_only:true as const }),
    ...(d.weekdays && { weekdays_only: true as const }), ...(d.first && { ask_first_booking: true as const }),
    ...(d.alternatives && { prepare_alternatives: true as const }), notice_hours: d.notice } }),
  ...(quotes(d.kind) && { sales: { required: d.required } }),
  ...(d.kind === 'hiring' && d.tracker && { hiring: { tracker: d.tracker } }),
  ...(d.kind === 'tenant' && { tenant_requests: {} }),
  ...(d.kind === 'outreach' && { follows_up: true as const }),
  ...(d.kind === 'invoices' && d.inbox && { reminds_invoices: { from: d.inbox.slug } }),
  ...(d.kind === 'errands' && { handles_errands: true as const }),
  ...(d.alerts.length && { case_alerts: d.alerts }),
});

export interface ReviewedTemplate {
  name: string; settings: DishAiAutomation; lines: string[]; note?: string;
  link?: { on: NonNullable<TemplateDraft['link']>['on']; target: Dish };
}
export const reviewTemplate = async (setup: EmailSetupOptions, d: TemplateDraft, data: Inventory): Promise<ReviewedTemplate> => {
  const issues = missing(d, data);
  const { box, model, note, event, other } = places(d, data);
  if (!box || !model || issues.length) throw new Error(issues.map(issue => issue.text).join(' '));
  const parsed = parseDishAiAutomation(settingsFor(d));
  if (!parsed.ok) throw new Error(parsed.reason);
  const settings = parsed.value;
  let text: string | undefined;
  if (settings.knowledge && note) {
    const row = await setup.readNote(note.memory_id);
    text = row.body ?? row.summary;
    if (row.memory_id !== note.memory_id || !text?.trim()) throw new Error('Check the shared note again.');
  }
  const lines = [
    `New mail in ${boxLabel(box)}. ${purposes[d.kind]}`, `${model.label} · ${model.goesTo}`, AI_AUTOMATION_ALIAS_NOTE,
    ...(note && text ? [`Recued may quote “${note.title}” to anyone who writes. Check the full note below.`] : []),
    ...(settings.booking && event ? [
      `${BOOKING_APP_NAMES[settings.booking.app]} · ${event.name}. ${d.days ? bookingDaysLabel(settings.booking) + '.' : d.weekdays ? 'Weekdays only.' : 'All available days.'} Flag changes within ${d.notice} hours.`,
      ...(d.first ? ['Always ask for a new booking without a previous confirmed booking for this verified sender.'] : []),
      ...(d.afternoons ? ['Only start from noon to before 5 pm in your time zone.'] : []),
      ...(d.alternatives ? ['If a selected time is gone, prepare two other openings on that day for review. No automatic send.'] : []),
      'Cancellations always require your approval.'] : []),
    ...(settings.sales ? ['Qualify leads using ' + d.required.join(', ') + '.'] : []),
    ...(settings.hiring ? [`Look up senders in ${HIRING_TRACKERS[settings.hiring.tracker]}. No hiring decisions. Always ask about stage changes and accepting offers.`] : []),
    ...(settings.tenant_requests ? ['Read Rental Book to identify tenants. No contractor or rent reminders are being set up.'] : []),
    ...(settings.reminds_invoices ? ['This also checks unpaid invoices across Invoice Book. Reminders use the selected inbox.'] : []),
    ...(settings.follows_up ? ['This also follows the reply watches you give Recued, including existing watches.'] : []),
    ...(settings.handles_errands ? ['This also checks your eligible commitments for errands.'] : []),
    ...(!['support','sales','booking','per_case'].includes(d.kind) ? ['Other incoming mail follows the support playbook.'] : []),
    `Replies speak for ${d.voice === 'owner' ? 'you' : 'your business'}. ${aiAutomationAiLine(settings) ?? ''}`,
    d.draft_only ? 'Only new emails. Keep replies as drafts in Chat. Auto and linked actions stay off.' :
    `Approval rules · ${gridPresetWords(d.grid.preset)}. Auto starts off. Before sending or booking, Recued asks you.`,
    ...gridDiff(newDishAiAutomation().grid, settings.grid),
    ...d.alerts.map(a => 'Notify me · ' + caseAlertLabel(a)),
    ...(d.link && other ? [`${CASE_STEP_LABELS[d.link.on]} → start “${other.name || other.recipe_id}”. This uses its own permissions and may run without asking. It gets the case ID and event only.`] : []),
  ];
  return { name: d.name, settings, lines, ...(text && { note: text }),
    ...(d.link && other && { link: { on: d.link.on, target: other } }) };
};

/** A case connection is a distinct reviewed trigger. Keep the new desk paused until it exists. */
export const startTemplate = async (call: FlowCall, review: ReviewedTemplate, copy?:{id:string;revision:string}): Promise<string> => {
  const { name, settings, link } = review;
  if (settings.draft_only && link) throw new Error('Draft-only support cannot start another automation.');
  const { dish } = await call('dishes.create', { recipe_id: EMAIL_AUTOMATION_RECIPE_ID, name,
    ai_automation: { ...settings, ...(link && { paused: true }) },...(copy && {playbook_copy:copy}) },{replay:false});
  if (!link) return dish.dish_id;
  try {
    if (!dish.ai_automation?.paused || dish.recipe_id !== EMAIL_AUTOMATION_RECIPE_ID) throw new Error('Check the new automation.');
    const to = link.target;
    const pattern = runLinkPattern(dish, { milestone: link.on });
    const { trigger } = await call('triggers.create', { after_dish_id: dish.dish_id, pattern,
      dish_id: to.dish_id, recipe_id: to.recipe_id, publisher_id: to.publisher_id, enabled: true });
    if (trigger.dish_id !== to.dish_id || trigger.pattern !== pattern || !trigger.enabled) throw new Error('Check the connection.');
    await call('dishes.update', { dish_id: dish.dish_id, ai_automation: { ...settings }, expected_ai_automation: dish.ai_automation });
    return dish.dish_id;
  } catch {
    throw new Error(`“${name}” was created. Check the automation and its connection before resuming or trying again.`);
  }
};
