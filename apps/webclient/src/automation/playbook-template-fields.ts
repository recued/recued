import {
  BOOKING_DAY_NAMES, AI_AUTOMATION_BOOKING_APP_IDS, AI_AUTOMATION_BOOKING_NOTICE_HOURS, AI_AUTOMATION_GRID_CELL_WORDS, BOOKING_APP_NAMES,
  CASE_STEP_LABELS, GRID_CELLS, GRID_PRESET_NAMES, HIRING_TRACKERS, SALES_LEAD_VARIABLES, gridCells, gridPresetWords,
  isActionRank, isAiAutomationBookingApp, isAiAutomationBookingNoticeHours, isCaseMilestone, isHiringTracker,
  isIncidentRank, isSalesLeadVariable, timedMilestone, type CaseAlert, type CaseMilestone,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { boxLabel } from './email-automation-setup.js';
import { option, gridEdit, gridFields } from './flow-preview.js';
import { type TemplateDraft, type Group, changedGroup, milestones, needsNote, offersTimes, quotes } from './playbook-template-model.js';
import { type Inventory, places, targets } from './playbook-template-review.js';

export const actionHtml = (id: string, html: string, primary = false, more = '') =>
  `<button type="button" data-template="${e(id)}"${primary ? ' class="af-primary"' : ''} ${more}>${html}</button>`;
export const action = (id: string, label: string, primary = false, more = '') =>
  actionHtml(id, e(label), primary, more);
export const picker = (name: string, title: string, choices: string) =>
  `<label>${e(title)}<select name="${e(name)}">${choices}</select></label>`;
const check = (name: string, text: string, checked: boolean) =>
  `<label class="pt-check"><input type="checkbox" name="${e(name)}"${checked ? ' checked' : ''}>${e(text)}</label>`;
const visit = (link: string, title: string) => `<a href="${e(link)}" target="_blank" rel="noopener">${e(title)} ↗</a>`;
const defaultMinutes = (on: CaseMilestone) => on === 'no_reply' ? 2880 : 60;
export const alertsFields = (options: CaseMilestone[], alerts: readonly CaseAlert[]) =>
  `<fieldset><legend>Notify me</legend>${options.map(on => {
    const rule = alerts.find(item => item.on === on);
    return check('alert-' + on, CASE_STEP_LABELS[on], !!rule)
      + (timedMilestone(on) && rule ? `<label>${on === 'no_reply' ? 'Minutes after sending' : 'Minutes before the appointment'}
        <input type="number" name="time-${on}" min="1" max="43200" value="${rule.minutes ?? defaultMinutes(on)}" required></label>` : '');
  }).join('')}</fieldset>`;
export const withAlert = (alerts: readonly CaseAlert[], on: CaseMilestone, enabled: boolean, minutes?: number): CaseAlert[] =>
  enabled && minutes !== undefined ? alerts.map(item => item.on === on ? { on, minutes } : item)
    : [...alerts.filter(item => item.on !== on), ...(enabled ? [{ on, ...(timedMilestone(on) ? { minutes: defaultMinutes(on) } : {}) }] : [])];

export const draftFields = (group: Group, d: TemplateDraft, base: TemplateDraft, data?: Inventory) => {
  const { box, overlap } = places(d, data);
  const html = () => {
    switch (group) {
      case 'start': return `<label>Automation name<input name="name" maxlength="80" required value="${e(d.name)}"></label>
        ${picker('box', 'Inbox', option('', 'Choose an inbox') + (data?.inboxes ?? []).map(row =>
          option(row.name, boxLabel(row), row === box)).join(''))}
        ${overlap ? `<p>This inbox is covered. <a href="#automation/flow/dishes/${encodeURIComponent(overlap.dish_id)}">View existing flow</a>.</p>` : ''}
        ${data && !data.inboxes.length ? visit('#connections','Connect an inbox') : ''}
        <p>This watches new mail. A replacement account must be chosen again.</p>`;
      case 'check': {
        const events = data?.events && 'types' in data.events && data.events.app === d.app ? data.events.types : [];
        return picker('model', 'Where the AI runs', option('', 'Choose an AI model') +
          (data?.models ?? []).map(row => option(row.id, row.label, row.id === d.model)).join(''))
          + (data && !data.models.length ? visit('#settings/ai-models', 'Connect an AI model') : '')
          + (needsNote(d.kind) ? picker('note', quotes(d.kind) ? 'Shared price note' : 'Shared note', option('', 'Choose a note')
            + (data?.notes ?? []).map(row => option(row.memory_id, row.title, row.memory_id === d.note)).join(''))
            + `<p>Anyone who writes may see these answers. ${visit('#data/memory','Open Memory')}</p>` : '')
          + (offersTimes(d.kind) ? picker('app', 'Booking app', option('', 'Choose an app')
            + AI_AUTOMATION_BOOKING_APP_IDS.map(app => option(app, BOOKING_APP_NAMES[app], app === d.app)).join(''))
            + (d.app ? picker('event', 'Appointment type', option('', 'Choose a type') +
              events.map(row => option(row.id, row.name, row.id === d.event)).join(''))
              + (!events.length ? `<p>${e(data?.events && 'unavailable' in data.events ? data.events.unavailable : 'No appointment types available.')} ${visit('#connections','Check connections')}</p>` : '') : '') : '')
          + (d.kind === 'hiring' ? picker('tracker', 'Hiring tracker', option('', 'Choose a tracker') +
            Object.entries(HIRING_TRACKERS).map(([key, label]) => option(key, label, key === d.tracker)).join(''))
            + visit('#connections','Check tracker connection') : '');
      }
      case 'job': return (offersTimes(d.kind) ? check('weekdays', 'Only Monday to Friday in my time zone', d.weekdays)
          + '<fieldset><legend>Offer and book on these days</legend>' + BOOKING_DAY_NAMES.map((label,i) =>
            check('day-' + (i+1), label, d.days?.includes(i+1) ?? (!d.weekdays || i < 5))).join('') + '</fieldset>'
          + check('afternoons','Start from noon to before 5 pm in my time zone',!!d.afternoons)
          + check('alternatives', 'Draft two other times if a slot is taken', !!d.alternatives)
          + picker('notice', 'Flag changes within', AI_AUTOMATION_BOOKING_NOTICE_HOURS.map(n =>
            option(n, n + ' hours', d.notice === n)).join('')) : '')
        + (quotes(d.kind) ? `<fieldset><legend>Required to qualify a lead</legend>${SALES_LEAD_VARIABLES.map(key =>
          check('lead-' + key, key[0]!.toUpperCase() + key.slice(1), d.required.includes(key))).join('')}</fieldset>` : '');
      case 'reply': return picker('voice', 'Speak for', option('business','My business',d.voice === 'business')
        + option('owner','Me',d.voice === 'owner')) + '<p>Replies keep the standard AI disclosure. You can edit a draft before sending it.</p>';
      case 'permission': {
        const rule = d.kind === 'support' ? check('draft_only', 'Save drafts only. Never send or start another automation.', !!d.draft_only) : '';
        if (d.draft_only) return rule + '<p>New email only. Review drafts in the case’s Chat. Auto stays off.</p>';
        return rule + picker('grid','Approval preset', (d.grid.preset === 'custom' ? option('custom','Custom',true) : '')
        + GRID_PRESET_NAMES.map(p => option(p, gridPresetWords(p), p === d.grid.preset)).join(''))
        + (offersTimes(d.kind) ? check('first','Always ask for a first booking',d.first) +
          '<p>A previous booking must be on this desk for the same verified sender. Other checks still apply.</p>' : '')
        + `<details><summary>Change one rule</summary>${gridFields()}${picker('cell','Permission', GRID_CELLS.map(cell =>
          option(cell, AI_AUTOMATION_GRID_CELL_WORDS[cell], cell === gridCells(d.grid).normal[3])).join(''))}</details>
          <p>Auto starts off. These rules also apply if you turn Auto on later.</p>`;
      }
      case 'follow': {
        if (d.draft_only) return '<p>This rule ends with a private draft. It has no connected actions.</p>';
        const choices = milestones(d.kind);
        return alertsFields(choices, d.alerts) + '<p>These reminders go to you, through your notification channels.</p>'
          + picker('target','Start another automation', option('', 'None') + (data ? targets(data) : []).map(row =>
            option(row.dish_id,(row.name || row.recipe_id) + ' · ' + row.dish_id.slice(-6),d.link?.target === row.dish_id)).join(''))
          + (d.link ? picker('on', 'When', choices.filter(on => !timedMilestone(on) || d.alerts.some(a => a.on === on))
            .map(on => option(on, CASE_STEP_LABELS[on], d.link?.on === on)).join(''))
            + '<p>The next automation receives the case ID and event. It uses its own permissions.</p>' : '');
      }
    }
  };
  return `<div class="pt-fields" data-group="${group}">${html()}
    ${action('reset','Reset this step',false,changedGroup(d, base, group) ? '' : 'hidden')}</div>`;
};

/** Edits only affect the draft. Form values identify choices in the inventory, never a new account. */
export const editField = (d: TemplateDraft, name: string, value: string, checked: boolean, data?: Inventory): TemplateDraft => {
  const next = { ...d };
  const hours = Number(value);
  if (name === 'name') next.name = value;
  if (name === 'box') {
    const box = data?.inboxes.find(row => row.name === value);
    if (box?.receive_incarnation) next.inbox = { slug: box.name, receive_incarnation: box.receive_incarnation };
    else delete next.inbox;
  }
  if (name === 'model') {
    const model = data?.models.find(item => item.id === value);
    if (model) next.model = model.id;
    else delete next.model;
  }
  if (name === 'app') {
    if (isAiAutomationBookingApp(value)) next.app = value;
    else delete next.app;
    delete next.event;
  }
  if (name === 'note' || name === 'event') {
    if (value) next[name] = value;
    else delete next[name];
  }
  if (name === 'tracker') {
    if (isHiringTracker(value)) next.tracker = value;
    else delete next.tracker;
  }
  if (name === 'afternoons' || name === 'weekdays' || name === 'first' || name === 'alternatives') next[name] = checked;
  if (name === 'draft_only' && d.kind === 'support') {
    if (checked && (d.alerts.length || d.link)) throw new Error('Remove follow-up steps before choosing drafts only.');
    if (checked) next.draft_only = true;
    else delete next.draft_only;
  }
  if (name === 'weekdays') delete next.days;
  if (/^day-[1-7]$/.test(name)) {
    const days = BOOKING_DAY_NAMES.map((_, i) => i+1)
      .filter(n => name === 'day-' + n ? checked : d.days?.includes(n) ?? (!d.weekdays || n <= 5));
    if (!days.length) throw new Error('Keep at least one booking day.');
    next.weekdays = days.join() === '1,2,3,4,5';
    if (next.weekdays || days.length === 7) delete next.days;
    else next.days = days;
  }
  if (name === 'notice' && isAiAutomationBookingNoticeHours(hours)) next.notice = hours;
  if (name === 'voice' && (value === 'business' || value === 'owner')) next.voice = value;
  if (name === 'grid' && value !== 'custom') next.grid = gridEdit(d.grid, value, '', 0, '');
  const key = name.slice(name.indexOf('-') + 1);
  if (name.startsWith('lead-') && isSalesLeadVariable(key)) {
    next.required = SALES_LEAD_VARIABLES.filter(n => n === key ? checked : d.required.includes(n));
    if (!next.required.length) throw new Error('Keep at least one detail to qualify a lead.');
  }
  if (name.startsWith('alert-') && isCaseMilestone(key)) {
    next.alerts = withAlert(d.alerts, key, checked);
    if (!checked && next.link?.on === key && timedMilestone(key)) delete next.link;
  }
  if (name.startsWith('time-') && isCaseMilestone(key)) {
    if (!Number.isInteger(hours) || hours < 1 || hours > 43200) throw new Error('Choose 1 to 43,200 minutes.');
    next.alerts = withAlert(d.alerts, key, true, hours);
  }
  if (name === 'target') {
    if (!value) delete next.link;
    else next.link = { target: value, on: d.link?.on ?? milestones(d.kind).find(on => !timedMilestone(on))! };
  }
  if (name === 'on' && next.link && isCaseMilestone(value)) next.link = { ...next.link, on: value };
  return next;
};

export const cellSelection = (root: HTMLElement) => {
  const val = (name: string) => root.querySelector<HTMLSelectElement>(`[name="${name}"]`)!.value;
  const rank = val('rank');
  const action = Number(val('action'));
  if (isIncidentRank(rank) && isActionRank(action)) return { rank, action, cell: val('cell') };
};
