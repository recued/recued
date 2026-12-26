import { AI_AUTOMATION_ALIAS_NOTE, AI_AUTOMATION_BOOKING_APP_IDS, AI_AUTOMATION_NOTE_CHOICES_MAX,
  BOOKING_APP_NAMES } from '@recued/contracts';
import { e, renderActionIcon as icon } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import { EMAIL_JOBS, emailExample } from './email-automation-examples.js';
import { availableTypes, boxLabel, dishPage, existing, missingChoices, noteChoices, resolve,
  type Choices, type Guide, type Plan } from './email-automation-choices.js';

const action = (key: string, label: string, primary = false, disabled = false) =>
  `<button type="button" id="eg-${key}" class="${primary ? 'eg-primary' : 'eg-link'}"${disabled ? ' disabled' : ''}>${e(label)}</button>`;
const option = (key: string, label: string, selected = '') =>
  `<option value="${e(key)}"${key === selected ? ' selected' : ''}>${e(label)}</option>`;
const select = (key: string, label: string, prompt: string, value: string, rows: readonly [string,string][]) =>
  `<label for="eg-${key}">${e(label)}</label><select id="eg-${key}"${rows.length ? '' : ' disabled'}>
    ${option('',prompt)}${rows.map(([id,text]) => option(id,text,value)).join('')}</select>`;
const link = (key: string, path: string, text: string) =>
  `<a id="eg-${key}" href="${e(path)}" target="_blank" rel="noopener">${e(text)} ↗</a>`;
const memory = () => link('memory','#data/memory','Open Memory');
const noteText = (text: string) => `<div class="eg-note" tabindex="0">${e(text)}</div>`;
const approval = (s: Guide) => `<div class="eg-rule"><strong>${icon('check')}You review every reply</strong>
  <p>${e(EMAIL_JOBS[s.job].review)}</p></div>`;
const jobSteps = (s: Guide) => `<ol class="eg-steps">
  <li><strong>Choose one inbox</strong><p>Only new messages in that inbox are included.</p></li>
  <li><strong>Choose where AI runs</strong><p>See which model will read the mail.</p></li>
  <li>${s.job === 'booking' ? '<strong>Connect your calendar</strong><p>Choose a booking app and the appointment to offer.</p>'
    : s.job === 'sales' ? '<strong>Share your prices</strong><p>Use a saved price note or write one here.</p>'
    : '<strong>Share your answers</strong><p>Choose a note or write one here.</p>'}</li></ol>`;

const jobs = (s: Guide) => `<h1>Set up email help</h1>
  <div class="eg-jobs" role="group" aria-label="Email jobs">
    ${Object.entries(EMAIL_JOBS).map(([id,item]) => `<button type="button" id="eg-${id}" data-job="${id}"
      aria-pressed="${s.job === id}"${s.writing ? ' disabled' : ''}>
      <svg aria-hidden="true" viewBox="0 0 24 24">${item.icon}</svg>
      <span>${e(item.title)}<small>${e(item.purpose)}</small></span></button>`).join('')}
  </div>
  <div class="eg-modes" role="group" aria-label="Email setup">
    <button type="button" id="eg-try" aria-pressed="${!s.editing}"${s.writing ? ' disabled' : ''}>Try an example</button>
    <button type="button" id="eg-edit" aria-pressed="${s.editing}">Use my inbox</button>
  </div>`;

const pendingNote = (s: Guide) => {
  if (!s.pending) return '';
  const { summary, requestId } = s.pending;
  const choices = s.data ? noteChoices(s.data).filter((_,i) => s.data!.notes[i]!.title === summary) : [];
  return `<section class="eg-recovery" id="eg-pending" tabindex="-1">
    <h3>Save unconfirmed</h3>
    ${s.error ? `<p role="alert">${e(s.error)}</p>` : ''}
    <p>“${e(summary)}” may already be in Memory. Your text is still here.</p>
    ${requestId ? '<p>Retry uses the original request to avoid a second copy.</p>' :
      '<p>This server can’t verify a retry. Check for an existing note before creating another.</p>'}
    <div class="eg-row">${action('inspect','Check saved notes',true)}
    ${requestId ? action('retry','Retry save') : ''}${memory()}</div>
    ${!s.inspected ? '' : choices.length ? `<p>Check the contents before choosing a copy. Titles can repeat.</p>
      ${select('candidate','Notes with this title','Inspect a note…',s.candidate?.id ?? '',choices)}
      ${s.candidate ? noteText(s.candidate.text) + action('adopt','Use this saved note',true) : ''}`
      : '<p>No matching title in the recent choices. Older notes may still be in Memory.</p>'}
    ${s.inspected && !requestId ? action('resume','Edit as a new note') : ''}
  </section>`;
};

const writer = (s: Guide) => {
  const draft = s.writing!;
  const lock = s.pending ? ' readonly' : '';
  return `${pendingNote(s)}<div class="eg-writer">
    <label for="eg-title">Note title</label><input id="eg-title" maxlength="120" value="${e(draft.title)}"${lock}>
    <label for="eg-body">${s.job === 'sales' ? 'Items and prices' : 'Answers you want to share'}</label>
    <textarea id="eg-body" rows="4" maxlength="4000"${lock}
      placeholder="${s.job === 'sales' ? 'Blue mugs cost £5 each.' : 'We close at 1 pm on Saturdays.'}">${e(draft.body)}</textarea>
    <p>Saving adds a note to Data → Memory, even if you leave setup.</p>
    <div class="eg-row">${s.pending ? '' : action('save','Save note',true)}${action('cancel','Cancel')}</div>
  </div>`;
};

const source = (s: Guide, data: Choices) => {
  const pick = s.selected;
  if (s.job === 'booking') {
    const types = availableTypes(data,pick);
    const events = data.events;
    return select('app','Booking app','Choose an app…',pick.app ?? '',
      AI_AUTOMATION_BOOKING_APP_IDS.map(app => [app,BOOKING_APP_NAMES[app]]))
      + (!events ? '<p>Choosing an app reads its appointment types.</p>' : !types.length
        ? `<p>${e('unavailable' in events ? events.unavailable : 'Add an appointment type in your booking app.')}
            ${link('booking-connect','#connections','Open Connections')}</p>`
        : select('event','Appointment type','Choose what to offer…',pick.event,types.map(t => [t.id,t.name])));
  }
  if (s.writing) return writer(s);
  const label = s.job === 'sales' ? 'Price note' : 'Note with answers';
  return `${select('note',label,'Choose a saved note…',pick.note,noteChoices(data))}
    ${pick.note ? s.preview?.id === pick.note
      ? `<div class="eg-preview"><strong>Shared with the automation</strong>${noteText(s.preview.text)}</div>`
      : action('preview','Read the note again') : ''}
    <p>Use only details you would share with any customer.</p>
    <div class="eg-row">${action('write','Write a new note')}${memory()}</div>
    <p>Setup offers up to ${AI_AUTOMATION_NOTE_CHOICES_MAX} recent notes.${data.recentOnly ? ' Older notes are in Memory.' : ''}</p>`;
};

const checklist = (s: Guide, data: Choices) => {
  if (s.writing) return '';
  const items = missingChoices(s,data);
  return items.length ? `<div class="eg-next"><strong>${items.length === 1 ? 'One choice left' : items.length + ' choices left'} before review</strong>
      <div class="eg-row">${items.map(({field,text}) =>
        `<button type="button" data-jump="${field}">${e(text)}</button>`).join('')}</div></div>`
    : '<div class="eg-done">All choices ready for review</div>';
};

const setup = (s: Guide, data: Choices) => {
  const pick = s.selected;
  const box = data.inboxes.find(row => row.name === pick.box);
  const conflict = box && existing(data,box);
  const model = data.models.find(row => row.id === pick.model);
  const plan = resolve(s.job,pick,data);
  const labels: [string, string | undefined][] = [
    ['Inbox',box && boxLabel(box)], ['AI model',model?.label],
    [s.job === 'booking' ? 'Appointment' : 'Shared note',s.writing ? 'Writing a note' : s.job === 'booking'
      ? availableTypes(data,pick).find(t => t.id === pick.event)?.name
      : noteChoices(data).find(([id]) => id === pick.note)?.[1]],
  ];
  return `<div class="eg-columns">
    <div class="eg-card"><header><h2>Choose what to use</h2>${s.pending ? '' : action('refresh','Refresh')}</header>
      ${checklist(s,data)}
      ${data.installed ? '' : `<div class="eg-alert">Install Customer Support / Reply Desk, then choose Refresh.
        ${link('install',serializeShellRoute('packs','customer-support-reply-desk'),'Open Reply Desk')}</div>`}
      ${select('box','Which inbox?','Choose one inbox…',pick.box,data.inboxes.map(row => [row.name,boxLabel(row)]))}
      ${data.inboxes.length ? '<p>All new mail in this inbox can be read. Other inboxes stay out.</p>'
        : `<p>Connect an inbox that can receive and send mail. ${link('connect','#connections','Open Connections')}</p>`}
      ${conflict ? `<div class="eg-alert" id="eg-existing" tabindex="-1">An automation already covers this inbox.
        <a href="${e(dishPage(conflict.dish_id))}">Open ${e(conflict.name || 'automation')}</a></div>` : ''}
      ${select('model','Where should AI read the mail?','Choose where it runs…',pick.model,data.models.map(row => [row.id,row.label]))}
      ${model ? `<p>${e(model.goesTo)}</p>` : !data.models.length ? link('models','#settings/ai-models','Set up an AI model') : ''}
      ${source(s,data)}
    </div>
    <aside class="eg-card eg-side">
      <div class="eg-summary"><header><h2>${e(EMAIL_JOBS[s.job].title)}</h2><small>Auto off</small></header>
        <dl>${labels.map(([name,value]) => `<dt>${e(name)}</dt><dd>${value ? e(value) : 'To choose'}</dd>`).join('')}</dl>
      </div>
      ${approval(s)}
      ${action('review','Review setup →',true,!!s.writing || !plan || (s.job !== 'booking' && !s.preview))}
      <p>Nothing starts until you review and confirm.</p>
    </aside>
  </div>`;
};

const review = (s: Guide, plan: Plan) => `<div class="eg-columns">
  <div class="eg-card"><header><h2>Review setup</h2>${s.checkingStart ? '' : action('back','Edit choices')}</header>
    <dl><dt>Job</dt><dd>${e(EMAIL_JOBS[s.job].title)}</dd>
      <dt>All new email in</dt><dd>${e(plan.box)}</dd>
      <dt>Where the AI runs</dt><dd>${e(plan.model)}</dd></dl>
    <p>${e(plan.goesTo)}</p><p>${e(AI_AUTOMATION_ALIAS_NOTE)}</p>
    <dl><dt>${s.job === 'booking' ? 'Appointment' : 'Shared note'}</dt><dd>${e(plan.source)}</dd></dl>
    ${plan.note ? noteText(plan.note) : ''}
  </div>
  <aside class="eg-card eg-side"><header><h2>What happens next</h2><small>Auto off</small></header>
    <ol class="eg-steps">
      <li><strong>New mail arrives</strong><p>Recued reads new messages in this inbox. Sample messages stay out.</p></li>
      <li><strong>You check the draft</strong><p>Open Approvals to read it. Change it in Chat or take over the conversation.</p></li>
      <li><strong>You decide</strong><p>Approving can send a real reply. ${e(EMAIL_JOBS[s.job].review)}</p></li>
    </ol>
    <div class="eg-rule"><strong>Start in rehearsal</strong>
      <p>You can pause the automation or change its rules from its page.</p></div>
    ${s.checkingStart ? '' : action('start','Start with approvals',true)}
  </aside>
</div>`;

export const guideHtml = (s: Guide, fromMail: boolean) => {
  const plan = s.reviewed ?? s.checkingStart;
  const message = s.receipt ? `“${s.receipt.title}” saved in Memory.` : s.message;
  return `<a href="#automation">← Automation</a>
    ${plan ? '<h1>Review email help</h1>' : jobs(s)}
    ${!plan && fromMail ? '<p class="eg-origin">Only the inbox name came from Mail. The selected email stays out of this setup.</p>' : ''}
    ${!s.editing ? `<div class="eg-columns">
      <section class="eg-card" aria-label="Example">${emailExample(s.job,s.scenario,s.sample)}</section>
      <aside class="eg-card eg-side"><header><h2>With your inbox</h2><small>Auto off</small></header>
        ${jobSteps(s)}${approval(s)}${action('begin','Choose what to use →',true)}
        <p>Nothing starts until you review and confirm.</p></aside></div>`
    : `<section aria-label="Setup" id="eg-panel" tabindex="-1">
      ${message ? `<p id="eg-receipt" class="eg-receipt" role="status" tabindex="-1">${e(message)}</p>` : ''}
      ${s.error && !s.pending ? `<div class="eg-alert" role="alert" id="eg-error" tabindex="-1">${e(s.error)}</div>` : ''}
      ${s.checkingStart ? `<div class="eg-recovery" id="eg-uncertain" tabindex="-1">
        <h2>Start unconfirmed</h2><p>${e(s.checkingStart.box)} may already have an automation. Check before starting again.</p>
        ${action('check-start','Check Automation',true)}</div>` : ''}
      ${plan ? review(s,plan) : s.data ? setup(s,s.data)
        : `<div class="eg-card"><h2>Choose what to use</h2>${action('refresh','Try again')}</div>`}
    </section>`}`;
};
