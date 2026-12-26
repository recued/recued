import {
  BOOKING_DAY_NAMES, bookingDays, bookingDaysLabel, CASE_STEP_LABELS, aiAutomationCanBeSales, aiAutomationCanBook, aiAutomationPlaybookPickOf,
  caseAlertLabel, isCaseMilestone, isCaseAlerts, timedMilestone, type CaseAlert, type CaseMilestone,
  type DishAiAutomation,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { caseLinkPattern } from '@recued/warehouse-events';
import { type FlowSource, type FlowStep, flowHref, settingsLink } from './flow-model.js';
import { writeAI, type FlowChange } from './flow-changes.js';
import { aiForFlow } from './flow-preview.js';
import type { FormContext } from './flow-forms.js';

export const activeMilestones = (settings: DishAiAutomation): CaseMilestone[] => {
  if (settings.draft_only) return [];
  const pick = aiAutomationPlaybookPickOf(settings);
  const choices: CaseMilestone[] = ['handed_over','no_reply'];
  if (pick === 'support' || pick === 'per_case') choices.push('resolved');
  if (aiAutomationCanBook(pick) && settings.booking) choices.push('booking_confirmed','booking_cancelled','booking_moved','before_booking');
  if (aiAutomationCanBeSales(pick)) choices.push('lead');
  if (settings.tenant_requests) choices.push('repair_reported');
  return choices;
};

/** Reminders on a case, and starts on a step of a case, came with 26.12.26. An older server refuses the first, and
 *  accepts the second without ever starting it: neither is offered there. */
export const offersCaseSteps = (source: FlowSource): boolean =>
  aiForFlow(source)?.works === 'mail' && source.limits !== undefined;

/** The steps of a case that can start another automation. */
export const caseStarts = (source: FlowSource): CaseMilestone[] => {
  const settings = aiForFlow(source)?.settings;
  return settings && offersCaseSteps(source) ? activeMilestones(settings)
    .filter(on => !timedMilestone(on) || settings.case_alerts?.some(a => a.on === on)) : [];
};

export const caseConnections = (source: FlowSource, settings: DishAiAutomation): FlowStep[] => {
  const paths: FlowStep[] = [];
  for (const alert of settings.case_alerts ?? []) paths.push({
    title: caseAlertLabel(alert), text: 'Notify you through your usual channels.', tag: 'Notification', role: 'case-options',
  });
  if (source.dish) for (const trigger of source.triggers) {
    const on = trigger.pattern.split('.')[2];
    if (!trigger.dish_id || !isCaseMilestone(on) || trigger.pattern !== caseLinkPattern(source.dish.dish_id,on)) continue;
    const target = source.dishes.find(d => d.dish_id === trigger.dish_id);
    const timer = settings.case_alerts?.find(rule => rule.on === on);
    const active = trigger.enabled && target?.enabled && !target.ai_automation?.draft_only && activeMilestones(settings).includes(on) && (!timedMilestone(on) || timer);
    paths.push({ title: timer ? caseAlertLabel(timer) : CASE_STEP_LABELS[on],
      text: (active ? 'Start ' : 'Inactive · ') + (target?.name || trigger.recipe_id), tag: active ? 'Connected' : 'Off',
      links: [{ label: 'View related flow', href: flowHref('triggers',trigger.trigger_id) },settingsLink('triggers',trigger.trigger_id)] });
  }
  return paths.length ? [{ role:'case-options', title:'When the case changes',
    text:'These steps wait for the actual case event. A finished recipe alone does not start them.', paths }] : [];
};

export const caseOptionsForm = ({ source, form, call }: FormContext) => {
  const settings = source.dish!.ai_automation!;
  const prior = settings.case_alerts ?? [];
  const options = [...new Set([...activeMilestones(settings), ...prior.map(rule => rule.on)])];
  const check = (key: string, label: string, on: boolean) =>
    `<label class="af-choice"><input type="checkbox" name="${e(key)}"${on ? ' checked' : ''}>${e(label)}</label>`;
  const booking = settings.booking;
  form.innerHTML = `<p>Choose when to notify you. Changes apply to new case events. Changing a timer retires pending reminders at the old time.</p>
    ${options.map(on => {
      const old = prior.find(a => a.on === on);
      return check(on,CASE_STEP_LABELS[on],!!old) + (timedMilestone(on) ? `<label data-timer="${on}">Minutes ${on === 'no_reply' ? 'after sending' : 'before the appointment'}
        <input type="number" min="1" max="43200" name="time-${on}" required value="${old?.minutes ?? (on === 'no_reply' ? 2880 : 60)}"></label>` : '');
    }).join('')}
    ${booking ? `<h3>Appointments</h3>${check('weekday','Only book Monday to Friday',!!booking.weekdays_only)}
      <fieldset><legend>Offer and book on these days in my time zone</legend>
        ${BOOKING_DAY_NAMES.map((label,i) => check('day-' + (i+1), label, bookingDays(booking).includes(i+1))).join('')}
      </fieldset>
      ${check('afternoons','Start from noon to before 5 pm in my time zone',!!booking.afternoons_only)}
      ${check('first','Always ask for a first booking', !!booking.ask_first_booking)}
      ${check('alternatives','Draft two other times if a slot is taken', !!booking.prepare_alternatives)}` : ''}
    <button type="submit" class="af-primary">Review changes</button>`;
  const update = () => {
    const data = new FormData(form);
    form.querySelectorAll<HTMLElement>('[data-timer]').forEach(label => {
      label.hidden = label.querySelector('input')!.disabled = !data.has(label.dataset.timer!);
    });
  };
  form.onchange = event => {
    const name = (event.target as HTMLInputElement).name;
    const fields = [...form.querySelectorAll<HTMLInputElement>('input[name^="day-"]')];
    const only = form.querySelector<HTMLInputElement>('input[name="weekday"]');
    if (only && name === 'weekday') fields.forEach((f,i) => { f.checked = !only.checked || i < 5; });
    if (only && name.startsWith('day-')) only.checked = fields.every((f,i) => f.checked === (i < 5));
    update();
  };
  update();
  return (): FlowChange => {
    const data = new FormData(form);
    const alerts: CaseAlert[] = options.filter(on => data.has(on)).map(on => ({ on,
      ...(timedMilestone(on) && { minutes:Number(data.get('time-' + on)) }) }));
    if (!isCaseAlerts(alerts)) throw new Error('Check the reminder times.');
    const lines: string[] = [];
    for (const a of prior) if (!alerts.some(n => n.on === a.on && n.minutes === a.minutes)) {
      lines.push('Stop notifying · ' + caseAlertLabel(a));
    }
    for (const a of alerts) if (!prior.some(n => n.on === a.on && n.minutes === a.minutes)) lines.push('Notify me · ' + caseAlertLabel(a));
    for (const on of options.filter(timedMilestone)) {
      const before = prior.find(a => a.on === on);
      const after = alerts.find(a => a.on === on);
      if (before?.minutes === after?.minutes) continue;
      for (const rule of source.triggers.filter(t => t.enabled && t.pattern === caseLinkPattern(source.dish!.dish_id, on))) {
        const target = source.dishes.find(d => d.dish_id === rule.dish_id);
        const name = target?.name || rule.recipe_id;
        lines.push(after ? `“${name}” can start at this time under its own permissions and may run without asking.`
          : `“${name}” stops receiving this event until the timer is set again.`);
      }
    }
    let changed = booking;
    if (booking) {
      const { weekdays_only, allowed_days, afternoons_only, ask_first_booking, prepare_alternatives, ...kept } = booking;
      const afternoons = data.has('afternoons');
      if (afternoons !== !!afternoons_only) lines.push(afternoons ? 'Only offer and book starts from noon to before 5 pm in your time zone.' : 'Allow appointments at any available hour.');
      const first = data.has('first');
      const days = BOOKING_DAY_NAMES.map((_,i) => i+1).filter(n => data.has('day-' + n));
      if (!days.length) throw new Error('Choose at least one booking day.');
      const weekdays = days.join() === '1,2,3,4,5';
      if (!weekdays && days.length < 7 && source.limits?.booking_days !== true)
        throw new Error('This server cannot limit bookings to those days. Handle bookings by hand or update the paired server.');
      if (days.join() !== bookingDays({ ...(weekdays_only && {weekdays_only}), ...(allowed_days && {allowed_days}) }).join())
        lines.push(weekdays ? 'Offer and book weekdays only.' : 'Offer and book · ' + bookingDaysLabel({ allowed_days: days }) + '.');
      if (first !== !!ask_first_booking) lines.push(first ? 'Always ask on first bookings.' : 'First bookings will use the normal grid. With Auto on, they could proceed without asking.');
      const draft = data.has('alternatives');
      if (draft !== !!prepare_alternatives) lines.push(draft ? 'Prepare two other openings on that day for review if the selected time is gone. Nothing is sent.' : 'Stop preparing alternative times automatically.');
      changed = { ...kept, ...(afternoons && {afternoons_only:true}), ...(draft && { prepare_alternatives:true }), ...(first && { ask_first_booking:true }), ...(weekdays ? { weekdays_only:true as const } : days.length < 7 ? { allowed_days: days } : {}) };
    }
    if (!lines.length) throw new Error('Make a change first.');
    return { title:'Change case steps?', confirm:'Save case steps', lines,
      apply: () => writeAI(call,source,{ case_alerts:alerts, ...(changed && { booking: changed }) }) };
  };
};
