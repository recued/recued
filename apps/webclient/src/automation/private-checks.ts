import { chatFlow, changes, labels, previousChoice, previousTask, rows, sampleBox, schedule, taskExample,
  time, type FlowItem } from './chat-flow.js';
import { monitorSample, replyChoice, replySample } from './chat-rehearsal.js';
import { guideFields, type Guide } from './chat-creation.js';
import { chatFlowStyles } from './chat-flow-styles.js';
import { reviewLanguage, taskListRefresh, taskReviewText } from './review-language.js';
import {
  changesChatEnd, RECUED_BUILTIN_SOURCE_ID, readWorkingDayClosedDates, mailFollowUpHref, zoneOffsetMsAt, type AutomationRef, type AutomationRequest,
  type AutomationReview, type AutomationStart, type AutomationStatus, type AutomationTaskScope,
  type AutomationTiming, type AutomationWatch, type AutomationSuggestionChoice,
} from '@recued/contracts';
import type { AutomationMonitor, MonitorCommand, MonitorSelection } from '@recued/contracts';
import { chooseMeeting, newMonitor, monitorInput, monitorNames, monitorTime, showMonitor, monitorResult, changeMonitor, showPayments, type PaymentList } from './monitor-review.js';
import { e, counted } from '@recued/ui-shared';
import { openGithub } from './github-conversations.js';
import { openGrowth } from './growth-dialog.js';
import type { FlowCall } from './flow-model.js';

const styles = `
.private-checks,.private-review {color:var(--fg);font:inherit;font-size:14px;line-height:1.5;overflow-wrap:anywhere;min-width:0}
.private-checks *, .private-review * {box-sizing:border-box;min-width:0;max-width:100%}
.private-checks {margin:10px 0}
.private-checks article,.private-review section {border:1px solid var(--border);background:var(--surface);border-radius:12px;padding:14px;display:grid;gap:8px}
.private-checks article+article {margin-top:8px}
.private-review {padding:0;width:min(520px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 28px);overflow:auto;
  border:1px solid var(--border);border-radius:18px;background:var(--surface);box-shadow:0 16px 80px #0003}
.private-review:not(.chat-flow-editor) .flow-sample:not(:empty) {padding:12px;border-inline-start:3px solid var(--accent);
  max-height:45vh;overflow:auto;background:color-mix(in srgb,var(--accent) 7%,var(--surface))}
.private-review .flow-sample:empty {display:none}
.private-review::backdrop {background:#14203570}
.private-review form {padding:clamp(16px,4vw,28px);display:grid;gap:16px}
.private-review h2 {font-size:1.4em;letter-spacing:-.02em}
:is(.private-checks,.private-review) :is(h2,h3,p,ol,ul) {margin:0}
:is(.private-checks,.private-review) :is(ol,ul) {padding-inline-start:22px}
:is(.private-checks,.private-review) :is(button,input,select) {background:var(--surface);font:inherit;color:inherit;
 border:1px solid var(--border);padding:8px 12px;min-height:42px;border-radius:9px}
:is(.private-checks,.private-review) button {cursor:pointer;font-weight:550;white-space:normal}
:is(.private-checks,.private-review) button:disabled {cursor:wait;opacity:.65}
:is(.private-checks,.private-review) :is(button:hover,button.primary) {background:color-mix(in srgb,var(--accent) 11%,var(--surface));border-color:var(--accent)}
:is(.private-checks,.private-review) :focus-visible {outline:2px solid var(--accent);outline-offset:2px}
:is(.private-checks,.private-review) .check-actions {display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.private-review [hidden] {display:none!important}
.private-review .check-field {display:grid;gap:5px}
.private-review .check-items {display:grid;max-height:28vh;overflow:auto}
.private-review .check-items label {display:flex;gap:10px;align-items:center;min-height:44px;border-bottom:1px solid var(--border)}
.private-review [data-meetings]:empty,.private-review [data-meetings]+p:empty {display:none}
.private-review [data-meetings] label {cursor:pointer;padding-block:6px}
.private-review [data-meetings] label:has(input:checked) {background:var(--flow-tint)}
.private-review input:is([type=checkbox],[type=radio]) {width:18px;height:18px;min-height:18px;flex-shrink:0}
.private-review [role=alert]:empty {display:none}
.private-review [role=alert] {border-inline-start:3px solid var(--accent);padding-inline-start:10px}
.private-review footer {position:sticky;bottom:0;background:var(--surface);padding:8px 0}
`;
const button = (action: string, label: string, primary = false) =>
  `<button type="button" data-check-action="${action}"${primary ? ' class="primary"' : ''}>${e(label)}</button>`;
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const scopeName = (scope: AutomationTaskScope, titles: readonly string[]) =>
  scope.kind === 'selected' ? (titles.length === 1 ? titles[0]! : 'Just these ' + titles.length + ' tasks')
    : scope.kind === 'due_week' ? 'Open tasks due this week' : 'All open Recued tasks';
const ref = ({ id, revision }: AutomationRef) => ({ id, revision });
const reason = (error: unknown) => error instanceof Error ? error.message : 'Couldn’t reach Recued. Try again.';

type Place = 'chat' | 'today' | 'automation';
export const createPrivateChecks = (
  doc: Document, call: FlowCall, place: Place, beginWork?: () => () => void,
  changeInChat?: (session: string, message: string, closeReview?: () => void) => boolean,
) => {
  let state: AutomationStatus | undefined;
  let root: HTMLElement | undefined;
  let disposed = false;
  let session: string | null = null;
  let lastMessage: string | undefined;
  let activeDialog: HTMLDialogElement | undefined;
  let editingMessage: string | undefined;
  let question: {id:string;step:Guide['step']}|undefined;
  const chat = place === 'chat';
  let generation = 0;
  let needsOnly = false;
  let unavailable = false;
  const messageRows = new Map<string, HTMLElement>();
  // A transcript redraw can replace the card even between starting a
  // sample and receiving it. Keep its output only for the exact item
  // in this status response. A fresh read never inherits a sample.
  const samples = new WeakMap<FlowItem,{status:AutomationStatus;node:HTMLElement}>();
  // Chat can redraw the transcript when focus returns from a date picker.
  // Keep an in-progress answer only for the same version and controls.
  const questions = new Map<string,{markup:string;node:HTMLElement}>();
  const actions = new Map<string, (target: HTMLButtonElement) => void>();
  const bind = (label: string, fn: (target: HTMLButtonElement) => void, primary = false) => {
    const id = 'row' + actions.size;
    actions.set(id, fn);
    return button(id, label, primary);
  };
  const handle = (event: Event) => {
    const action = (event.target as Element | null)?.closest?.<HTMLButtonElement>('[data-check-action]');
    if (action && !action.closest('dialog')) actions.get(action.dataset.checkAction!)?.(action);
  };
  const refresh = async () => {
    const requested = ++generation;
    try {
      const next = await call('ai_automation.request.status', undefined);
      if (disposed || requested !== generation) return;
      state = next?.version === 3 ? next : undefined;
      unavailable = !state;
    } catch {
      if (disposed || requested !== generation) return;
      unavailable = true;
    }
    render();
  };
  const open = (trigger: HTMLButtonElement, item?: AutomationStart | AutomationReview | AutomationWatch,
    requested?: MonitorSelection['kind'], monitor?: AutomationMonitor,
    mode?: 'preview'|'edit'|'pick'|'when'|'scope'|'meeting', earlier?: ReturnType<typeof previousTask>) => {
    if (!state || disposed || !trigger.isConnected) return;
    if (activeDialog) {
      activeDialog.querySelector('h2')?.focus();
      const alert=activeDialog.querySelector<HTMLElement>('[role=alert]');
      if (alert && !alert.textContent) alert.textContent='Close this review before opening another.';
      return;
    }
    const parent = chat ? trigger.closest<HTMLElement>('.private-checks') : undefined;
    const anchor = parent ? [...messageRows].find(([,host])=>host===parent)?.[0] : undefined;
    if (chat && (!parent || !anchor)) return;
    const returnLabel = trigger.textContent;
    const dialog = doc.createElement('dialog');
    activeDialog = dialog;
    editingMessage = anchor;
    const finish = beginWork?.();
    dialog.className = parent ? 'private-review chat-flow-editor' : 'private-review';
    dialog.setAttribute('aria-labelledby', 'private-check-title');
    dialog.innerHTML = `<style>${styles}${parent ? chatFlowStyles : ''}</style><form method="dialog" novalidate></form>`;
    const form = dialog.querySelector('form')!;
    if (parent) parent.replaceChildren(dialog);
    else doc.body.appendChild(dialog);
    let busy = false;
    let revising = false;
    let screen = 0;
    let sampleVersion = 0;
    const canRehearse=state.can_rehearse===true;
    let origin = item && 'kind' in item ? item : undefined;
    let review = item && 'status' in item && item.status === 'review' ? item : undefined;
    let job = item && 'status' in item && item.status !== 'review' ? item : undefined;
    const selected = new Map<string, string>();
    const zone = state.zone;
    const now = state.now;
    let language = reviewLanguage(doc.defaultView?.navigator.language ?? 'en');
    const paint = (title: string, body: string, controls: string, closeLabel='Close') => {
      form.lang = 'en';
      form.oninput=null;
      screen++;
      form.innerHTML = `<h2 tabindex="-1" id="private-check-title">${e(title)}</h2>${body}
        <p role="alert"></p><footer class="check-actions">${controls}${button('close', closeLabel)}</footer>`;
      dialog.scrollTop = 0;
      form.querySelector('h2')?.focus();
    };
    const close = () => {
      if (activeDialog !== dialog) return;
      activeDialog = undefined;
      editingMessage = undefined;
      dialog.remove();
      finish?.();
      if (!disposed) {
        if (anchor) {
          render();
          if (revising) return;
          const host=messageRows.get(anchor);
          const controls=host?.querySelectorAll('button');
          const focus=controls && ([...controls].find(b=>b.textContent===returnLabel) ?? controls[0]);
          focus?.focus();
          if (host && focus && focus.textContent!==returnLabel) {
            const pane=host.closest('.chat-thread-messages');
            if (pane && focus.getBoundingClientRect().bottom-host.getBoundingClientRect().top < pane.clientHeight)
              host.scrollIntoView({block:'start'});
          }
        } else if (trigger.isConnected) trigger.focus();
        else root?.querySelector('button')?.focus();
      }
    };
    dialog.addEventListener('close', close);
    if (parent) dialog.addEventListener('keydown',event=>{
      if (event.key==='Escape'&&!busy) { event.preventDefault();event.stopPropagation();dialog.close(); }
    });
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    const error = (message: string) => { form.querySelector('[role=alert]')!.textContent = message; };
    const needsSchedule = () => !!(review?.needs_schedule_review || origin?.needs_schedule_review);
    const checkEnd = () => changesChatEnd(origin, {
      kind: form.querySelector<HTMLSelectElement>('[name=kind]')?.value,
      through: form.querySelector<HTMLInputElement>('[name=through]')?.value,
    });
    const edit = () => {
      const scope = review?.request.scope ?? origin?.scope;
      const picking=mode==='pick' && !!origin;
      const timing = review?.request.timing ?? origin?.timing ?? origin?.incomplete ?? (origin?.kind === 'result'
        ? { kind: 'weekly' as const, weekday: 1, time: '09:00' } : undefined);
      const fixed = !!origin?.scope && !picking;
      const chooseList = origin?.kind === 'result' && origin.scope?.kind === 'selected';
      const local = RECUED_BUILTIN_SOURCE_ID('task');
      const lists = !fixed ? state?.connected_task_lists ?? [] : [];
      const connected = review && review.proof.completion !== 'recued' ? review.proof.source : picking ? origin?.selected_source : undefined;
      const priorList = connected ? lists.find(l=>l.label === connected) : undefined;
      if (connected && !priorList) return error('The task list changed. Close this review and check the account again.');
      if (scope?.kind === 'selected') scope.ids.forEach((id, i) => selected.set(id,
        review?.proof.tasks[i]?.title ?? origin?.titles[i] ?? 'Selected task'));
      const date = new Date(now + zoneOffsetMsAt(now, zone)).toISOString().slice(0, 10);
      paint(picking?'Select tasks':'Check tasks for me', `
        <label class="check-field"${picking?' hidden':''}>Which tasks?
          <select name="scope"${fixed && !chooseList ? ' disabled' : ''}>
            ${chooseList ? '<option value="">Choose the same tasks or a fresh list</option>' : ''}
            <option value="selected">${chooseList ? 'Only the tasks in this answer' : 'Only tasks I select'}</option>
            <option value="due_week">Open tasks due this week</option>
            <option value="open">All open Recued tasks</option>
          </select>
        </label>
        <section data-select><strong data-count></strong>
          ${lists.length ? `<label class="check-field">Account and task list<select name="list">
            <option value="${e(local)}">Recued tasks</option>
            ${lists.map(l=>`<option value="${e(l.id)}"${l.id === priorList?.id ? ' selected' : ''}>${e(l.label)}</option>`).join('')}
          </select></label><p>Connected lists can leave tasks out. Choose individual tasks. Changing lists clears the selection.</p>` : ''}
          <label class="check-field" ${fixed ? 'hidden' : ''}>${lists.length ? 'Find tasks' : 'Find Recued tasks'}<input name="search" type="search" autocomplete="off"></label>
          <div class="check-items" data-items></div>
          <div class="check-actions" data-pages></div>
        </section>
        ${picking?'':`<p data-fresh>Each check reads your Recued list again. The week runs Monday through Sunday.</p>
        <label class="check-field">How often?
          <select name="kind"><option value="once">Once</option><option value="daily">Every day</option><option value="weekly">Every week</option></select>
        </label>
        <label class="check-field" data-once>Date<input type="date" min="${date}" name="date" value="${timing?.kind === 'once' ? e(timing.date ?? '') : ''}"></label>
        <label class="check-field" data-weekly>Day<select name="weekday"><option value="">Choose a day</option>${dayNames.map((label, index) =>
          `<option value="${index + 1}">${label}</option>`).join('')}</select></label>
        <label class="check-field">Time in ${e(zone)}<input type="time" name="time" value="${e(timing?.time ?? (parent?'':'09:00'))}"></label>
        <label class="check-field" data-repeat>Last day, if any<input type="date" min="${date}" name="through"
          value="${timing && timing.kind !== 'once' ? e(timing.through ?? '') : ''}"></label>
        ${state?.guided_tasks ? '<label class="check-field" data-skips>Skip dates (YYYY-MM-DD, separated by commas)<textarea name="skips" rows="2">'+
            e(timing && timing.kind!=='once' ? timing.skip_dates?.join(', ') ?? '' : '')+'</textarea></label>' : ''}
        ${earlier && origin ? previousChoice(earlier) : ''}`}
        ${!picking && (needsSchedule() || changesChatEnd(origin,{})) ? '<div data-confirm-schedule><p role="note">'
          + (needsSchedule() ? 'This draft was made before the schedule check. Check how often it runs and when it ends.'
            : 'You changed the last day shown in Chat. Check when this will stop.')
          + '</p><label><input type="checkbox" name="confirm-schedule"> I checked this schedule</label></div>' : ''}
        <p>Only you will see the result in Today. Nothing will be sent.</p>`,
        picking?button('save-selection','Use selected tasks',true):button('preview', 'Review check', true));
      const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
      field('scope').value = picking ? 'selected' : chooseList ? '' : scope?.kind ?? 'selected';
      if (!picking) {
        field('kind').value = timing?.kind ?? 'once';
        field('weekday').value = String(timing?.kind === 'weekly' ? timing.weekday ?? '' : '');
      }
      const sync = () => {
        if (picking) return;
        const note=form.querySelector<HTMLElement>('[data-confirm-schedule]');
        if (note) note.hidden=!needsSchedule() && !checkEnd();
        const single = field('kind').value === 'once';
        const skips=form.querySelector<HTMLElement>('[data-skips]');
        if (skips) skips.hidden=single;
        const select = !field('scope').value || field('scope').value === 'selected';
        for (const [key, visible] of Object.entries({ once: single, weekly: field('kind').value === 'weekly',
          repeat: !single, select, fresh: !select })) form.querySelector<HTMLElement>('[data-' + key + ']')!.hidden = !visible;
      };
      if (!picking) field('kind').onchange = field('scope').onchange = sync;
      const confirmation=form.querySelector<HTMLInputElement>('[name=confirm-schedule]');
      if (confirmation) form.oninput=event=>{
        if (event.target!==confirmation) { confirmation.checked=false; sync(); }
      };
      sync();
      const items = form.querySelector<HTMLElement>('[data-items]')!;
      const count = () => { form.querySelector('[data-count]')!.textContent = selected.size + ' selected'; };
      const pages = form.querySelector<HTMLElement>('[data-pages]')!;
      let page = 0;
      let sequence = 0;
      const current = screen;
      const load = async () => {
        const token = ++sequence;
        count();
        if (fixed) {
          items.innerHTML = [...selected.values()].map(title => `<span>${e(title)}</span>`).join('');
          return;
        }
        const search = field('search').value.trim();
        const source_id = lists.length ? field('list').value : local;
        try {
          const result = await call('work_entity.list', { kind: 'task', source_id,
            sync_states: ['live'], limit: 20, offset: page * 20, ...(search ? { search } : {}) });
          if (token !== sequence || current !== screen || disposed) return;
          items.innerHTML = result.entities.flatMap(task => task._kind !== 'task' || task.source_id !== source_id ? [] : [
            `<label><input type="checkbox" value="${e(task.id)}" ${selected.has(task.id) ? 'checked' : ''}>
              <span>${e(task.title)}${task.done ? ' · Done' : ''}</span></label>`,
          ]).join('') || '<p>No matching tasks.</p>';
          items.onchange = event => {
            const input = event.target as HTMLInputElement;
            const row = result.entities.find(task => task.id === input.value);
            if (row?._kind !== 'task') return;
            if (input.checked) selected.set(row.id, row.title); else selected.delete(row.id);
            count();
          };
          pages.innerHTML = (page > 0 ? button('prev', 'Previous') : '') + (result.total > (page + 1) * 20 ? button('next', 'Next') : '');
          pages.onclick = event => {
            const key = (event.target as HTMLElement).dataset.checkAction;
            if (key === 'prev' || key === 'next') { page += key === 'prev' ? -1 : 1; void load(); }
          };
        } catch (err) { if (current === screen && token === sequence) error(reason(err)); }
      };
      if (lists.length) field('list').onchange = () => {
        selected.clear();
        items.replaceChildren();
        pages.replaceChildren();
        field('search').value = '';
        page = 0;
        void load();
      };
      field('search').oninput = () => { page = 0; void load(); };
      void load();
    };
    const kind = requested ?? origin?.monitor?.kind;
    const reports=state.saved_reports ? state.jobs.filter(j=>j.status==='active' && !j.restricted &&
      j.request.timing.kind==='weekly' && j.request.scope.kind!=='selected' && j.request.time_zone===zone) : [];
    const chooseReport=(selected?:AutomationWatch)=>{
      const choices=reports.map(j=>'<option value="'+e(j.id)+'"'+(j.id===selected?.id?' selected':'')+'>'+
        e(scopeName(j.request.scope,j.titles)+' · '+schedule(j.request.timing)+' · '+zone)+'</option>').join('');
      paint('One extra report',choices ?
        '<label class="check-field">Weekly task report<select name="report"><option value="">Choose a report</option>'+
        choices+'</select></label><label class="check-field">Extra date<input name="date" type="date" value="'+
        e(origin?.saved_report?.date ?? '')+'"></label><p>Use the saved time and filter once. Your weekly schedule stays the same.</p>'
        : '<p>No active weekly task report is available. Check the report in Automation.</p>',
        choices ? button('preview-report','Review extra check',true) : '');
    };
    let monitorForm:Node[]|'meeting'|undefined;
    let editingMonitor:AutomationMonitor|undefined;
    let picked:ReturnType<typeof chooseMeeting>|undefined;
    const changeMeeting=()=>{
      if (!parent || !state?.monitors?.can_change_meeting || kind!=='meeting' || !origin?.monitor?.event) return;
      const delay=form.querySelector<HTMLInputElement>('[name=delay]')?.value;
      if (monitor?.state==='review') {
        editingMonitor=monitor;
        monitor=undefined;
      }
      picked=chooseMeeting(origin,delay ?? String(editingMonitor?.meeting_minutes ?? origin.monitor.minutes ?? 10),
        paint,button,zone,now,form,call);
    };
    const reviewMonitor=():MonitorCommand=>{
      const selection=monitorInput(form,kind!,origin);
      const input={time_zone:zone,...(editingMonitor && {replaces:ref(editingMonitor)})};
      if (picked && selection.kind==='meeting' && origin)
        return {...input,action:'change_meeting',start_id:origin.id,start_revision:origin.revision ?? 1,
          selection:{...selection,event:picked()}};
      return {...input,action:'review',selection,...(origin && {start_id:origin.id}),
        ...(selection.kind==='meeting' && origin?.revision && {start_revision:origin.revision})};
    };
    let monitorChange='';
    let list:PaymentList|undefined;
    const payments=(snapshot:PaymentList)=>showPayments(snapshot,paint,button,time(snapshot.checked_at,zone)+' · '+zone);
    const show = () => {
      if (origin?.saved_report) return chooseReport();
      if (monitor) {
        showMonitor(monitor,(title,body,controls)=>{
          const sample=monitor?.state==='review' && (canRehearse ? monitor.can_rehearse : parent && monitor.can_activate!==false);
          paint(title,(sample?monitorChange:'')+body+(sample?sampleBox:''),
            (sample?button('try-monitor',canRehearse?'Try it':'See example'):'')+
            (sample && canRehearse?button('refresh','Refresh review'):'')+
            (sample && monitorForm?button('edit-monitor','Edit'):'')+controls);
          const refresh=form.querySelector<HTMLButtonElement>('[data-check-action=refresh]');
          if (refresh) refresh.hidden=true;
        },button,time);
        return;
      }
      if (kind) {
        newMonitor(kind,origin,paint,button,zone,form,call,error,state?.monitors,!!parent);
        if (parent) guideFields(form,kind);
        return;
      }
      if (origin?.reply) {
        const { mailbox, subject, sent_at, recipients, existing } = origin.reply;
        const when = origin.timing?.kind === 'once' ? origin.timing : undefined;
        const source = '<p><strong>' + e(subject || 'No subject') + '</strong><br>Sent from ' + e(mailbox)
          + ' · ' + e(time(sent_at, zone)) + '</p>';
        if (existing) {
          paint('Reply watch', source + '<p>' + (existing.automated ? 'Your mailbox automation follows up.' : 'This conversation already has a watch.')
            + ' Reviewed time · ' + e(time(existing.at, zone)) + '</p><a href="' + e(mailFollowUpHref(existing.id))
            + '">Open current watch</a>', '');
        } else {
          paint('Draft if they don’t reply', source + `
            <label class="check-field">Whose reply counts?
              <select name="recipient">${recipients.length > 1 ? '<option value="">Choose one person</option>' : ''}
                ${recipients.map(a => '<option>' + e(a) + '</option>').join('')}
              </select></label>
            <label class="check-field">Check once on<input type="date" name="date" value="${e(when?.date ?? '')}"></label>
            <label class="check-field">Time in ${e(zone)}<input type="time" name="time" value="${e(when?.time ?? '')}"></label>
            <p>A reply from this person stops the watch. Automatic replies and replies from others don’t count.</p>
            <p>If there’s no reply, save one draft to this person only. Check Needs you for problems. Sending requires your review.</p>`,
          (parent ? button('try-reply',canRehearse?'Try it':'See example') : '') + button('reply', 'Start draft-only watch', true));
          if (parent) {
            form.querySelector('[role=alert]')!.insertAdjacentHTML('beforebegin',sampleBox);
            form.oninput=()=>{
              sampleVersion++;
              form.querySelector('[data-flow-sample]')?.replaceChildren();
              error('');
            };
            guideFields(form,'mail');
          }
        }
      } else if (job) {
        const j = job;
        const active = j.status === 'active';
        const resumable = j.status === 'paused' || j.status === 'held';
        paint('View flow', `
          <strong>${e(j.restricted ? j.source : scopeName(j.request.scope, j.titles))} · ${labels[j.status]}</strong>
          <ol><li>${e(schedule(j.request.timing))} in ${e(j.request.time_zone)}</li>
          <li>${j.restricted ? 'Check task access in Settings.' : 'Read ' + e(j.source) + '. ' +
            (j.request.scope.kind === 'selected' ? e(j.titles.join(' · ')) : e(taskListRefresh(j.request.timing)))}</li>
          <li>Show a private result in Today. Flag any task I can’t verify.</li></ol>
          ${j.next_at ? '<p>Next check · ' + e(time(j.next_at, zone)) + '</p>' : ''}
          ${j.last ? '<section><h3>Checked ' + e(time(j.last.checked_at, zone)) + '</h3>'
            + (j.last.issue ? '<p>' + e(j.last.issue) + '</p>' : '') + (j.last.tasks.length || !j.last.issue ? rows(j.last.tasks) : '') + '</section>' : ''}
          ${active || resumable ? '<p>Pausing or stopping prevents future checks. Past results stay private. Resuming skips missed checks.</p>' : ''}`,
          (reports.some(r=>r.id===j.id) ? button('copy-report','Run on another day') : '')
            + (active ? button('pause', 'Pause') : resumable ? button('resume', 'Resume') : '')
            + (active || resumable ? button('stop', 'Stop') : '')
            + (j.last && !j.last.seen ? button('acknowledge', 'Mark seen') : ''));
      } else if (review) {
        const r = review;
        const {m,body} = taskReviewText(r,language);
        const earlierMessage=!r.saved_report && anchor && lastMessage && anchor!==lastMessage;
        paint(m.heading,(earlierMessage ? '<p role="note"><strong>'+e(m.earlier)+'</strong></p>' : '')+(r.saved_report ? '<p>One extra check. The weekly report stays the same and must still be active on this date.</p>' :
          parent ? changes(r.previous,r.request.scope,r.request.timing,r.request.time_zone) : '')+body
          + (parent ? button('try-task','Try it')+sampleBox : '')
          + (r.proof.completion === 'recued' ? button('history',m.history) + '<section aria-live="polite" data-past></section>' : '')
          + (r.needs_schedule_review ? '<p role="note">'+m.recheck+'</p>' : r.can_activate ? '' : '<p>'+m.disabled+'</p>'),
          (r.can_activate ? button('activate', r.request.timing.kind === 'once' ? m.check : m.start, true) : '')
            + (r.saved_report ? '' : button('edit', m.edit))
            + (!r.saved_report && anchor && anchor===lastMessage && changeInChat ? button('revise','Change in Chat') : '')
            + button('discard', m.discard),m.close);
        form.lang = language;
        form.querySelector<HTMLSelectElement>('[name=language]')!.onchange = event => {
          if (busy) return;
          language = reviewLanguage((event.target as HTMLSelectElement).value);
          show();
          form.querySelector<HTMLSelectElement>('[name=language]')!.focus();
        };
      } else edit();
    };
    let submission = '';
    let lastInput = '';
    const act = async (action: string) => {
      if (busy || disposed || action === 'prev' || action === 'next') return;
      if (action === 'close') { dialog.close(); return; }
      if (action==='copy-report' && job) return chooseReport(job);
      if (action === 'edit') { edit(); return; }
      if (action==='revise' && review && session && anchor && changeInChat) {
        if (anchor!==lastMessage) return error('Use the latest Chat answer to make changes.');
        // WebKit restores the previous focus on close. Finish that step
        // before focusing the composer, within the owner's click.
        const opened = changeInChat(session,anchor,()=>{
          revising=true;
          dialog.close();
          close();
        });
        if (!opened) error('Finish your current message before making a change.');
        return;
      }
      if (action==='change-meeting') return changeMeeting();
      if (action==='edit-monitor' && monitorForm && monitor?.state==='review') {
        editingMonitor=monitor;
        monitor=undefined;
        if (monitorForm==='meeting') return show();
        form.replaceChildren(...monitorForm);
        form.querySelector('h2')?.focus();
        return;
      }
      busy = true;
      const buttons = form.querySelectorAll('button');
      buttons.forEach(b => b.disabled = true);
      try {
        error('');
        if (!action.startsWith('try-')) form.querySelector('[data-flow-sample]')?.replaceChildren();
        if (action.startsWith('try-')) {
          const result = form.querySelector<HTMLElement>('[data-flow-sample]');
          if (!result) return;
          const version=++sampleVersion;
          result.textContent='Checking your choices…';
          let html='';
          try {
            if (action==='try-task' && review) html=await taskExample(call,review.request.scope,zone,review);
            if (action==='try-monitor' && monitor) html=await monitorSample(call,monitor,canRehearse);
            if (action==='try-reply' && origin?.reply) html=await replySample(call,form,origin,zone,canRehearse);
          } catch (err) {
            if (version!==sampleVersion || !result.isConnected || disposed) return;
            result.replaceChildren();
            throw err;
          }
          if (version!==sampleVersion || !result.isConnected || disposed) return;
          result.innerHTML=html;
          const refresh=form.querySelector<HTMLButtonElement>('[data-check-action=refresh]');
          if (refresh) refresh.hidden=true;
          result.focus();
          return;
        }
        if (action==='preview-report') {
          const values=new FormData(form);
          const source=reports.find(j=>j.id===values.get('report')), date=values.get('date');
          if (!source || typeof date!=='string' || !date) return error('Choose a weekly report and date.');
          const key=JSON.stringify([ref(source),date]);
          if (lastInput!==key) { submission=crypto.randomUUID(); lastInput=key; }
          const result=await call('ai_automation.request.preview',{saved_report:ref(source),date,submission_id:submission,
            ...(origin && {start_id:origin.id})});
          if ('verdict' in result) return error(result.message);
          origin=undefined;
          job=result.status==='existing' ? result.job : undefined;
          review=result.status==='review' ? result : undefined;
          show();
        } else if (!monitor && kind==='invoices' && (action==='new-payment-list' ||
            (action==='review-monitor' && new FormData(form).get('what')==='overdue_once'))) {
          const sender=new FormData(form).get('sender');
          if (!list && !sender) return error('Choose a sending mailbox.');
          const [desk,from]=list ? [list.desk,list.from] : JSON.parse(String(sender)) as [string,string];
          const result=await call('ai_automation.request.rehearse',{kind:'overdue_reminders',
            choice:{desk,from,time_zone:zone,...(origin && {start_id:origin.id})}});
          if (!dialog.isConnected || disposed) return;
          if (!result.payments) return error('Couldn’t verify the overdue invoices. Try again.');
          list={desk,from,checked_at:result.checked_at,payments:result.payments,outcomes:new Map()};
          payments(list);
        } else if (!monitor && list && action.startsWith('review-payment-')) {
          const index=Number(action.slice('review-payment-'.length));
          const row=list.payments.ready[index];
          if (!row || list.outcomes.has(index)) return;
          monitor=await call('ai_automation.request.monitor',{action:'review',time_zone:zone,
            selection:{kind:'invoices',action:'remind_once',desk:list.desk,from:list.from,ref:row.ref},
            preview:{checked_at:list.checked_at,proof:row.proof},...(origin && {start_id:origin.id})});
          list.selected=index;
          monitorChange='';
          show();
        } else if (monitor || (kind && action === 'review-monitor')) {
          const command = monitor ? changeMonitor(monitor,action) : reviewMonitor();
          // Keep the visible choice fixed while its review is in flight.
          const controls=command.action==='change_meeting'
            ? [...form.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input:enabled,select:enabled')] : [];
          controls.forEach(c=>c.disabled=true);
          const updated = await call('ai_automation.request.monitor',command).finally(()=>{
            controls.forEach(c=>c.disabled=false);
          });
          if (parent && (command.action==='review' || command.action==='change_meeting') && updated.state==='review' && origin &&
              updated.message_id===origin.message_id && updated.session_id===origin.session_id) {
            // Keep the owner's fields locally while this editor is open.
            // Only the returned steps and reference can be approved.
            monitorForm=kind==='meeting'?'meeting':[...form.childNodes];
            if (command.selection.kind==='meeting') {
              origin={...origin,monitor:command.selection,titles:[updated.title],
                ...(command.action==='change_meeting' && {revision:command.start_revision+1})};
              picked=undefined;
            }
            if (command.action==='change_meeting') {
              monitorChange='<p class="flow-changes">Meeting changed. Review the new details before starting.</p>';
            } else if (editingMonitor) {
              const old=editingMonitor;
              const changes=[updated.title,...updated.steps].filter(s=>s!==old.title&&!old.steps.includes(s));
              monitorChange=changes.length?'<div class="flow-changes"><strong>What changed</strong>'+
                changes.map(s=>'<p>'+e(s)+'</p>').join('')+'</div>':'';
            }
          }
          if (monitor && command.action==='refresh') {
            const old=monitor;
            const fresh=updated.steps.filter(s=>!old.steps.includes(s));
            monitorChange='<div class="flow-changes"><strong>Review refreshed</strong><p>Check this version before starting.</p>'+
              fresh.slice(0,3).map(s=>'<p>'+e(s)+'</p>').join('')+'</div>';
          }
          editingMonitor=undefined;
          monitor=updated;
          if (list && list.selected!==undefined && (action==='send_once' || action==='stop')) {
            const outcome=action==='stop' ? 'Discarded.' : monitor.one_reminder==='sent' ? 'The mailbox accepted this email.' :
              monitor.one_reminder==='not_sent' ? 'The email was not sent.' : 'Send unconfirmed. Check Sent mail. Recued will not retry.';
            list.outcomes.set(list.selected,outcome);
            delete list.selected;
            monitor=undefined;
            payments(list);
          } else if (monitor.state === 'stopped') dialog.close();
          else show();
        } else if (review && action === 'history') {
          const sample = await call('ai_automation.request.history', ref(review));
          const past = form.querySelector<HTMLElement>('[data-past]')!;
          const total = sample.eligible + sample.excluded + sample.unknown;
          past.innerHTML = (sample.last_week ? '<h3>Last week’s latest matching check</h3><p>'+
            e(time(sample.last_week.at,zone))+' · '+e(zone)+'</p>'+(sample.last_week.issue?'<p>'+e(sample.last_week.issue)+'</p>':'')+
            (sample.last_week.tasks.length || !sample.last_week.issue ? rows(sample.last_week.tasks) : '') : '<p>No matching check from last week in this sample.</p>')+
            '<h3>Estimate from ' + counted(total, 'matching check') + '</h3><p>' + e(time(sample.from, zone))
            + ' to ' + e(time(sample.through, zone)) + (sample.limited ? ' · latest 200 checks sampled' : '')
            + '</p><p>' + sample.eligible + ' with open tasks · ' + sample.excluded + ' with none · '
            + sample.unknown + ' unverified.</p><p>Uses only past results for this selection. Nothing was run or approved.</p>'
            + sample.examples.map(ex => '<p>' + e(time(ex.at, zone)) + ' · ' + e(ex.outcome) + ' '
              + button('sample-' + ex.job_id, 'View flow') + '</p>').join('');
          return;
        } else if (review && action.startsWith('sample-')) {
          const example = state?.jobs.find(j => j.id === action.slice(7));
          if (!example) return error('This check is no longer available.');
          if (parent) { job=example;review=undefined;show();return; }
          close();
          open(trigger, example);
          return;
        } else if (origin?.reply && action === 'reply') {
          const watch = await call('ai_automation.request.reply',replyChoice(form,origin,zone));
          origin.reply.existing = { id: watch.id, at: watch.check_at, automated: watch.automation_follows_up === true };
          show();
        } else if (action==='save-selection' && origin) {
          if (!selected.size) return error('Select at least one task.');
          await call('ai_automation.request.refine',{id:origin.id,revision:origin.revision ?? 1,time_zone:zone,
            field:'scope',scope:{kind:'selected',ids:[...selected.keys()]}});
          question=undefined;
          dialog.close();
        } else if (action === 'preview') {
          const value = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
          const verifySchedule=needsSchedule() || checkEnd();
          if (verifySchedule && !form.querySelector<HTMLInputElement>('[name=confirm-schedule]')?.checked)
            return error('Check the schedule before continuing.');
          if (!value('scope')) return error('Choose the same tasks or a fresh list.');
          const kind = value('kind');
          const time = value('time');
          const skip_dates=kind!=='once' && form.elements.namedItem('skips')
            ? readWorkingDayClosedDates(value('skips').split(/[\s,]+/u).filter(Boolean)) : [];
          const end = { ...(value('through') && { through:value('through') }), ...(skip_dates.length && {skip_dates}) };
          if (!time || (kind === 'once' && !value('date'))) return error('Choose a date and time.');
          if (kind === 'weekly' && !value('weekday')) return error('Choose a weekday.');
          const timing: AutomationTiming = kind === 'once' ? { kind, time, date: value('date') }
            : kind === 'daily' ? { kind, time, ...end } : { kind: 'weekly', time, weekday: Number(value('weekday')), ...end };
          const scope: AutomationTaskScope = value('scope') === 'selected' ? { kind: 'selected', ids: [...selected.keys()] }
            : { kind: value('scope') === 'open' ? 'open' : 'due_week', source_id: RECUED_BUILTIN_SOURCE_ID('task') };
          if (scope.kind === 'selected' && !scope.ids.length) return error('Select at least one task.');
          const request: AutomationRequest = { timing, scope, destination: 'today', time_zone: zone };
          const previous = earlier && origin ? value('previous-draft') : 'keep';
          if (!previous) return error('Choose whether to replace the earlier draft or keep both.');
          const key = JSON.stringify([request, previous]);
          if (lastInput !== key) { submission = crypto.randomUUID(); lastInput = key; }
          const result = await call('ai_automation.request.preview', { request, submission_id: submission,
            ...(verifySchedule && {confirm_schedule:true as const}),
            ...(previous==='replace' && earlier ? {previous_chat:earlier.ref} : {}),
            ...(origin ? { start_id: origin.id,...(origin.revision && {start_revision:origin.revision}) } : {}), ...(review ? { replaces: ref(review) } : {}),
            ...(origin?.kind === 'result' && origin.scope?.kind === 'selected' && scope.kind !== 'selected'
              ? { fresh_from_result: true as const } : {}) });
          if ('verdict' in result) return error(result.message);
          if (result.status === 'existing') job = result.job;
          else { review = result; origin = undefined; lastInput = ''; }
          show();
        } else if (review && action === 'activate') {
          const receipt = await call('ai_automation.request.activate', ref(review));
          paint('Task check saved', '<p>First check · ' + e(time(receipt.first_at, zone)) + '. See the result in Today.</p>', '');
        } else if (review && action === 'discard') {
          await call('ai_automation.request.discard', ref(review));
          dialog.close();
        } else if (job && (action === 'pause' || action === 'resume' || action === 'stop' || action === 'acknowledge')) {
          job = await call('ai_automation.request.control', { ...ref(job), action });
          show();
        }
        await refresh();
      } catch (err) {
        const refresh=form.querySelector<HTMLButtonElement>('[data-check-action=refresh]');
        if (refresh && (action==='try-monitor' || action==='activate' || action==='send_once')) refresh.hidden=false;
        error(reason(err));
        form.querySelector('[role=alert]')?.scrollIntoView({block:'nearest'});
      } finally { busy = false; buttons.forEach(b => b.disabled = false); }
    };
    form.onsubmit = event => event.preventDefault();
    form.onclick = event => {
      const action = (event.target as Element)?.closest?.<HTMLElement>('[data-check-action]')?.dataset.checkAction;
      if (action) void act(action);
    };
    if (mode==='meeting') changeMeeting();
    else if (mode==='edit' || mode==='when' || mode==='scope') edit(); else show();
    if (parent) {
      parent.setAttribute('data-current-chat-flow','');
      dialog.show();
    } else dialog.showModal();
    if (mode==='preview' && monitor?.state==='review' && monitor.can_rehearse && canRehearse) void act('try-monitor');
    if (mode==='preview' && origin?.scope && origin.timing && !earlier && !needsSchedule()) void act('preview');
    if (mode==='when' || mode==='scope') form.querySelector<HTMLElement>(mode==='when'?'[name=kind]':'[name=scope]')?.focus();
    else form.querySelector('h2')?.focus();
  };
  const needs = (job: AutomationWatch) => job.status === 'held' || !!(job.last?.issue && !job.last.seen);
  const render = (previous = root) => {
    if (disposed) return;
    actions.clear();
    if (!state || unavailable) {
      questions.clear();
      if (activeDialog && chat) activeDialog.close();
      for (const host of messageRows.values()) {
        host.replaceChildren();
        host.hidden = true;
      }
      if (root) {
        root.replaceChildren();
        root.hidden = true;
      }
      if (root && place === 'automation' && unavailable && !needsOnly) {
        root.hidden = false;
        root.innerHTML = '<details><summary>Private task checks unavailable</summary><p>Reconnect or update your paired server to review an exact selection.</p></details>';
      }
      return;
    }
    const data = state;
    const setting = (title: string, change: AutomationSuggestionChoice) => bind(title, async b => {
      b.disabled = true;
      try {
        await call('ai_automation.request.suggestions', change);
        await refresh();
      } catch (err) {
        const alert = doc.createElement('span');
        alert.setAttribute('role', 'alert');
        alert.textContent = reason(err);
        b.after(alert);
      } finally { b.disabled = false; }
    });
    const suggestions = data.suggestions;
    const card = (title: string, text: string, controls: string, extra = '') =>
      `<article><strong>${e(title)}</strong>${text ? '<p>' + e(text) + '</p>' : ''}${extra}<div class="check-actions">${controls}</div></article>`;
    const jobCard = (j: AutomationWatch) => {
      const issue = needs(j);
      const result = j.last;
      const title = j.restricted ? j.source : scopeName(j.request.scope, j.titles);
      return card((issue ? 'Needs you · ' : '') + title,
        (place !== 'today' ? labels[j.status] + ' · ' : '') +
        (issue && result?.issue ? result.issue : j.next_at ? 'Next check · ' + time(j.next_at, j.request.time_zone) : schedule(j.request.timing)),
        bind('View flow', b => open(b, j)), place === 'today' && result
          ? '<p>Checked ' + e(time(result.checked_at, j.request.time_zone)) + '</p>'
            + (result.tasks.length || !result.issue ? rows(result.tasks) : '') : '');
    };
    const monitors = data.monitors?.entries ?? [];
    const inspect = (m:AutomationMonitor) => bind(m.state === 'review' ? 'Review' : 'View flow', b => open(b,undefined,undefined,m));
    if (chat) {
      const latest = lastMessage ? messageRows.get(lastMessage) : undefined;
      const pane = latest?.closest<HTMLElement>('.chat-thread-messages');
      const follow = pane && pane.scrollHeight-pane.scrollTop-pane.clientHeight<36 && latest?.hidden;
      let previous: string | undefined;
      let style = '<style>'+styles+chatFlowStyles+'</style>';
      for (const [id, host] of messageRows) {
        const last = previous;
        previous = id;
        if (activeDialog && id===editingMessage) {
          host.setAttribute('data-current-chat-flow','');
          if (!host.contains(activeDialog)) host.replaceChildren(activeDialog);
          host.hidden=false;
          continue;
        }
        const here = (item:{session_id?:string;message_id?:string}) =>
          item.session_id===session && item.message_id===id;
        const start = data.starts.find(here);
        const checks = monitors.filter(here);
        const review = data.reviews.find(here);
        const jobs = data.jobs.filter(here);
        const cards:FlowItem[]=[];
        const flow = (item:FlowItem) => {
          cards.push(item);
          const earlier = item===start ? previousTask(data,session,last,start) : undefined;
          const canRevise = id===lastMessage && (item===review && !review.saved_report || item===start && !start.reply && !start.monitor && !start.saved_report);
          const focusDraft=()=>{
            const current=messageRows.get(id);
            const target=current?.querySelector<HTMLElement>('[data-create-question]') ??
              current?.querySelector<HTMLElement>('.flow-changes') ??
              current?.querySelector<HTMLElement>('.flow-heading');
            if (target) {
              target.tabIndex=-1;
              target.focus({preventScroll:true});
              target.scrollIntoView({block:'nearest'});
            }
          };
          const guide:Guide|undefined=data.guided_tasks && item===start && !start.monitor && !start.reply && !start.saved_report ? {
            step:question?.id===id ? question.step : undefined,call,
            ask:step=>{
              question={id,step};
              render();
              focusDraft();
            },
            save:async (b,change)=>{
              const card=b.closest<HTMLElement>('.chat-flow')!;
              const buttons=card.querySelectorAll('button');
              buttons.forEach(button=>button.disabled=true);
              try {
                await call('ai_automation.request.refine',{...change,id:start.id,revision:start.revision ?? 1,time_zone:data.zone});
                if (disposed || session!==start.session_id) return;
                question=undefined;
                await refresh();
                if (session===start.session_id && !disposed && !activeDialog) focusDraft();
              } catch(err) {
                const message=card.querySelector<HTMLElement>('[role=alert]')!;
                message.textContent=reason(err);
                message.scrollIntoView({block:'nearest'});
              } finally {buttons.forEach(button=>button.disabled=false);}
            },
          } : undefined;
          return chatFlow(item,data.zone,{
            bind,refresh,guide,
            ...(data.monitors?.can_change_meeting && start?.monitor?.kind==='meeting' && start.monitor.event &&
              (item===start || ('state' in item && item.state==='review' && item.meeting_minutes!==undefined)) &&
              {changeMeeting:(b:HTMLButtonElement)=>open(b,start,undefined,'state' in item?item:undefined,'meeting')}),
            open:(b,mode)=>'state' in item ? open(b,undefined,undefined,item,mode) : open(b,item,undefined,undefined,mode,earlier),
            preview:async (b,scope,draft)=>{
              const out=b.closest('.chat-flow')!.querySelector<HTMLElement>('[data-flow-sample]')!;
              const sample={status:data,node:out};
              samples.set(item,sample);
              const current=()=>out.isConnected && !disposed && state===data && samples.get(item)===sample;
              b.disabled=true;
              out.textContent='Checking the current list…';
              try {
                const html=await taskExample(call,scope,data.zone,draft);
                if (current()) {
                  out.innerHTML=html;
                  out.focus();
                }
              } catch (err) { if (current()) out.textContent=reason(err); }
              finally { b.disabled=false; }
            },
            ...(canRevise && changeInChat && {chat:(b:HTMLButtonElement)=>{
              const out=b.closest('.chat-flow')!.querySelector<HTMLElement>('[data-flow-sample]')!;
              samples.delete(item);
              out.textContent=session && changeInChat(session,id)
                ? 'Tell me what to change in your next message. You’ll review any new draft before it runs.'
                : 'Finish your current message before making a change.';
            }}),
          },earlier);
        };
        const offer = start && suggestions?.offers.includes(start.id);
        const body = (review ? flow(review) : '') + checks.map(flow).join('') + jobs.map(flow).join('')
          + (start?.kind==='request' && (!checks.length || start.monitor?.overdue_once) ? flow(start) : '');
        const controls = (offer ? '<p>You asked for this report on three different days. Want it in Today?</p>' : '')
          + (start?.kind==='result' && !checks.length ? bind('Do this regularly',b=>open(b,start)) : '')
          + (offer ? setting('Skip for 30 days', { action:'dismiss',start_id:start.id })
            + setting('Don’t suggest this', { action:'suppress',start_id:start.id }) : '')
          + (start?.kind==='result' && (!start.monitor || suggestions?.invoices) && start.scope?.kind!=='selected' && suggestions?.enabled
            ? setting('Forget for suggestions', { action:'forget',start_id:start.id }) : '');
        // Show one editable flow for an explicit quoted correction. The
        // old draft stays recoverable until the owner accepts the change.
        const referenced=body && (review || (start && !start.reply && !start.monitor)) && !jobs.length &&
          data.starts.some(s=>s.session_id===session && s.reply_to===id && !s.separate && !s.monitor && !s.reply);
        const visible=referenced ? '<details><summary>Earlier draft</summary>'+body+'</details>' : body;
        host.toggleAttribute('data-current-chat-flow',!!body && id===lastMessage);
        host.innerHTML = body || controls ? style+visible
          + (controls ? '<div class="check-actions">'+controls+'</div>' : '') : '';
        // Each flow card has its own sample slot, including when one
        // message contains both a review and another draft.
        if (cards.some(item=>samples.has(item))) {
          const slots=host.querySelectorAll<HTMLElement>('.chat-flow > [data-flow-sample]');
          if (slots.length===cards.length) cards.forEach((item,index)=>{
            const sample=samples.get(item);
            if (sample?.status===data) slots[index]!.replaceWith(sample.node);
          });
        }
        const editable=host.querySelector<HTMLElement>('[data-create-question]');
        if (editable && start) {
          const markup=JSON.stringify([start.id,start.revision,data.zone,editable.innerHTML]);
          const cached=questions.get(id);
          if (cached?.markup===markup) editable.replaceWith(cached.node);
          else questions.set(id,{markup,node:editable});
        } else questions.delete(id);
        host.hidden = !body && !controls;
        if (!host.hidden) style='';
      }
      // A status response can arrive after Chat pinned the answer. Follow
      // only if the user is still at the end, never while reading history.
      if (follow && latest && !latest.hidden && pane) {
        const offset=latest.getBoundingClientRect().top-pane.getBoundingClientRect().top;
        if (offset>0) pane.scrollTop+=Math.max(0,offset-8);
      }
    } else if (root) {
      // A late Overview response replaces the whole panel. Keep the
      // owner's open sections, never the old controls or their actions.
      const disclosure = (name: 'monitors' | 'suggestions') => {
        const expanded = previous?.querySelector?.('details[data-private-section="' + name + '"][open]');
        return '<details data-private-section="' + name + '"' + (expanded ? ' open' : '') + '>';
      };
      const jobs = data.jobs.filter(j => needsOnly ? needs(j) : place === 'today'
        ? j.last && (!j.last.seen || needs(j)) : j.status !== 'stopped' || j.last);
      const growth = data.growth;
      const growthCard = growth && ((place==='automation' && !needsOnly) || growth.ready || growth.notice || growth.issue)
        ? card('Marketing & Audience Growth', growth.state==='setup'
          ? 'Find public discussions and creators, prepare sourced drafts and review every step privately.'
          : growth.state==='unavailable' ? 'Pack unavailable. Reinstall to recover your review or clear the saved data here.'
          : [growth.business, growth.scheduled!==undefined ? growth.scheduled+' scheduled' : growth.state==='active' ? 'Scheduled' : growth.state==='paused' ? 'Paused' : 'Manual',
              growth.ready+' to review',growth.issue ?? growth.notice].filter(Boolean).join(' · '),
          bind(growth.state==='setup' ? 'Set up audience growth' : growth.state==='unavailable' ? 'Manage saved growth data' : 'Review audience growth',trigger=>{
            if (activeDialog) return;
            const finish=beginWork?.();
            activeDialog=openGrowth(doc,call,data.zone,data.now,()=>{
              activeDialog=undefined;
              finish?.();
              if (!disposed) {
                trigger.focus();
                void refresh();
              }
            });
          },!!growth.ready)) : '';
      const github = data.github;
      const githubCard = github && ((place==='automation' && !needsOnly) || github.ready)
        ? card('GitHub Conversations',
          (github.installed ? '' : 'Pack unavailable. Saved conversations remain here. ') +
          github.ready+' to review · '+github.total+' tracked',
          bind('Review GitHub conversations',trigger=>{
            if (activeDialog) return;
            const finish=beginWork?.();
            activeDialog=openGithub(doc,call,data.zone,data.now,()=>{
              activeDialog=undefined;
              finish?.();
              if (!disposed) {
                trigger.focus();
                void refresh();
              }
            });
          },!!github.ready)) : '';
      const body = githubCard + growthCard + (place === 'automation' && data.can_preview && !needsOnly
        ? bind('Check tasks for me', b => open(b)) : '')
        + (place === 'automation' && !needsOnly ? data.reviews.map(r =>
          card(r.needs_schedule_review?'Check schedule':'Ready for review', schedule(r.request.timing), bind('Review', b => open(b, r)))).join('') : '')
        + jobs.map(jobCard).join('')
        + monitors.map(m => {
          const issue = m.state === 'held' || m.notices.some(n => n.issue && !n.seen);
          const visible = needsOnly ? issue : place !== 'today' || m.notices.some(n => !n.seen) || issue;
          if (!visible) return '';
          const status = m.state === 'review' ? 'Ready for review' : labels[m.state];
          return card(m.title, (issue ? 'Needs you' : status) + (m.next_at ? ' · Next ' + monitorTime(m,time) : ''),
            inspect(m), place === 'today' ? monitorResult({...m, notices:m.notices.filter(n => !n.seen).slice(0,1)},time) : '');
        }).join('')
        + (place === 'automation' && !needsOnly && data.monitors?.available.length
          ? disclosure('monitors') + '<summary>More private checks</summary><div class="check-actions">'
            + data.monitors.available.filter(k => k !== 'meeting' && k !== 'protection').map(k => bind(monitorNames[k], b => open(b,undefined,k))).join('')
            + '</div>' + (data.monitors.available.includes('protection') ? '<p>To keep time free, select one calendar block in Chat and ask to protect it from new bookings.</p>' : '')
            + (data.monitors.available.includes('meeting') ? '<p>For a meeting, select one event in Chat and ask for a check after it ends.</p>' : '')
            + '</details>' : '')
        + (place === 'automation' && !needsOnly && suggestions
          ? disclosure('suggestions') + '<summary>Report suggestions · ' + (suggestions.enabled ? 'On' : 'Off') + '</summary>'
            + '<p>Offer a schedule after I ask for the same task report on three different days in 30 days. Keep only local references. Turning this off clears those references.</p>'
            + setting(suggestions.enabled ? 'Turn off suggestions' : 'Turn on suggestions', { action: suggestions.enabled ? 'disable' : 'enable' })
            + (suggestions.invoices !== undefined ? '<p>Overdue reports for this Invoice Book · ' + (suggestions.invoices ? 'On' : 'Off') + '</p>'
              + setting(suggestions.invoices ? 'Exclude Invoice Book' : 'Include Invoice Book reports',
                {action:suggestions.invoices ? 'exclude_invoices' : 'include_invoices'}) : '')
            + (suggestions.suppressed ? setting('Reset dismissed suggestions', { action: 'reset' }) : '') + '</details>' : '');
      root.hidden = !body;
      root.innerHTML = body ? '<style>' + styles + '</style>' + body : '';
    }
  };
  const listen = () => {
    if (!disposed && !activeDialog) void refresh();
  };
  if (place !== 'chat') void refresh();
  const timer = place !== 'chat' ? doc.defaultView?.setInterval(() => {
    if (!doc.hidden && !root?.contains(doc.activeElement) && !root?.querySelector('details[open]')) listen();
  }, 60_000) : undefined;
  doc.defaultView?.addEventListener?.('focus', listen);
  return {
    mount(parent: HTMLElement, onlyNeeds = false) {
      const previous = root;
      root = parent.querySelector?.<HTMLElement>('[data-private-checks]') ?? undefined;
      if (!root) return;
      needsOnly = onlyNeeds;
      root.className = 'private-checks';
      root.onclick = handle;
      render(previous);
    },
    conversation(id: string | null, last: string | undefined) {
      // Collapse a pending confirmation when a newer answer arrives.
      // Keep unfinished edits and in-flight requests intact in this Chat.
      const newer = !!last && last!==lastMessage && editingMessage===lastMessage
        && activeDialog?.querySelector('button[data-check-action=activate]:enabled,button[data-check-action=send_once]:enabled');
      if (activeDialog && (session!==id || newer)) {
        activeDialog.close();
        activeDialog.remove();
        activeDialog=undefined;
        editingMessage=undefined;
      }
      messageRows.clear();
      if (session === id && last === lastMessage) return;
      question=undefined;
      questions.clear();
      generation++;
      session = id;
      lastMessage = last;
      state = undefined;
      if (id && last) void refresh();
    },
    answer(id: string, row: HTMLElement) {
      const host = doc.createElement('div');
      host.className = 'private-checks';
      host.hidden = true;
      host.onclick = handle;
      messageRows.set(id, host);
      row.appendChild(host);
      if (id===editingMessage && activeDialog) {
        host.setAttribute('data-current-chat-flow','');
        host.appendChild(activeDialog);
        host.hidden=false;
      }
      if (state && id === lastMessage) render();
    },
    dispose() {
      disposed = true;
      generation++;
      doc.defaultView?.removeEventListener?.('focus', listen);
      if (timer !== undefined) doc.defaultView?.clearInterval(timer);
      activeDialog?.close();
      questions.clear();
      messageRows.clear();
    },
  };
};
