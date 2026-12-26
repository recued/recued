import { RECUED_BUILTIN_SOURCE_ID, MAIL_FOLLOW_UP_LABELS, type MailFollowUpCursor, type AutomationMonitor, type AutomationStart, type MonitorCommand, type Project,
  type MonitorSelection, type AutomationTiming, type MonitorStatus, type AutomationRehearsalResult, type InvoiceReminderCoverage } from '@recued/contracts';
import { e, projectLines } from '@recued/ui-shared';
import type { FlowCall } from './flow-model.js';
import { meetingPicker } from './meeting-picker.js';

export const monitorNames:Record<MonitorSelection['kind'],string> = {
  protection:'Protect this time', invoices:'Invoice Book', meeting:'After this meeting', project:'New overdue project tasks', commitments:'My open commitments',
};
export const meetingDraftTitle = (draft?:AutomationStart) =>
  draft?.monitor?.kind==='meeting' && draft.titles.length===1 ? draft.titles[0]! : monitorNames.meeting;
type Button = (action:string, label:string, primary?:boolean) => string;
type Show = (title:string, body:string, controls:string) => void;
type When = (at:number, zone:string) => string;
export const monitorTime = (job:AutomationMonitor, when:When) => {
  if (job.next_at===undefined) return '';
  if (job.kind!=='meeting') return when(job.next_at,job.time_zone);
  return new Intl.DateTimeFormat(undefined,{timeZone:job.time_zone,month:'short',day:'numeric',year:'numeric',
    hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(job.next_at);
};
const field = (name:string, label:string, type:string, value:string, locked=false) =>
  '<label class="check-field">' + e(label) + '<input name="' + name + '" type="' + type + '" value="' + e(value) + '"' + (locked?' readonly':'') + '></label>';
const select = (name:string,label:string,options:string) =>
  '<label class="check-field">' + e(label) + '<select name="' + name + '">' + options + '</select></label>';
const pick = (value:string, title:string, chosen=false) =>
  '<option value="' + e(value) + '"' + (chosen ? ' selected' : '') + '>' + e(title) + '</option>';
export const reminderSummary=(r:InvoiceReminderCoverage)=>{
  if (r.include==='future') return 'Only invoices that become overdue after you start. Skip invoices already overdue.';
  const chosen=r.count ? r.count+(r.count===1?' invoice':' invoices') : 'the invoices';
  return r.include==='fixed' ? 'Only '+chosen+' you choose. Leave out new invoices.'
    : 'Include '+chosen+' you choose, plus invoices that become overdue after you start.';
};
const watchPicker = (form: HTMLFormElement, call: FlowCall) => {
  const details = form.querySelector<HTMLDetailsElement>('[data-reply-selection]');
  if (!details) return;
  const rows = details.querySelector<HTMLElement>('.check-items')!;
  const more = details.querySelector<HTMLButtonElement>('button')!;
  const status = details.querySelector<HTMLElement>('[role=status]')!;
  let cursor: MailFollowUpCursor | undefined;
  const seen = new Set<string>();
  const load = async () => {
    more.disabled = true;
    status.textContent = 'Reading saved watches…';
    try {
      const page = await call('mail.follow_up.list',{limit:50,...(cursor && {cursor})});
      if (!details.isConnected) return;
      for (const w of page.watches) {
        if (seen.has(w.id) || !['waiting','draft_ready','needs_attention'].includes(w.state)) continue;
        seen.add(w.id);
        const title = [w.mail_ref.slug,w.subject || 'No subject',w.waiting_for?.address,MAIL_FOLLOW_UP_LABELS[w.state]]
          .filter(Boolean).join(' · ');
        rows.insertAdjacentHTML('beforeend','<label><input type="checkbox" name="watch" value="' + e(w.id)
          + '" data-revision="' + e(String(w.revision)) + '">' + e(title) + '</label>');
      }
      cursor = page.next_cursor ?? undefined;
      more.hidden = !cursor;
      status.textContent = seen.size ? '' : cursor ? 'No open watches on this page.' : 'No open watches.';
    } catch {
      more.hidden = false;
      status.textContent = 'Couldn’t read reply watches. Try again.';
    } finally { more.disabled = false; }
  };
  more.onclick = () => { void load(); };
  details.ontoggle = () => {
    if (!details.open) return;
    details.ontoggle = null;
    void load();
  };
};

export function chooseMeeting(origin:AutomationStart, minutes:string, show:Show, button:Button, zone:string,
  now:number, form:HTMLFormElement, call:FlowCall) {
  const title=origin.titles[0];
  show('Choose a different meeting',(title?'<p>Current meeting · <bdi>'+e(title)+'</bdi></p>':'')+
    '<label class="check-field">Calendar<select name="calendar" disabled></select></label>'+
    '<label class="check-field">Date in '+e(zone)+'<input type="date" name="meeting-day" disabled></label>'+
    '<div role="radiogroup" aria-label="Other meetings" class="check-items" data-meetings></div>'+
    '<p role="status"></p><button type="button" data-more hidden>Load more meetings</button>'+
    '<button type="button" data-retry hidden>Try again</button>'+
    field('delay','Minutes after the confirmed end','number',minutes)+
    '<p>Review checks the new meeting and its notes. Nothing runs until you approve.</p>',
    button('review-monitor','Review new meeting',true));
  return meetingPicker(form,call,origin.monitor!.event!,zone,now);
}

/** Finds the project to watch as the owner types. What it cannot find out leaves the list as it is, so one can always be
 *  chosen: until 2026-12-25 every search failed (the server refused it for projects) and locked the list below. */
export const projectSearch = (call:FlowCall, offer:(rows:ReturnType<typeof projectLines>, first:string)=>void,
  error:(text:string)=>void) => {
  let seq = 0;
  let read:Project[] = [];
  const show = (rows:Project[], typed:string, more=false) => {
    error('');
    offer(projectLines(rows), more ? 'First 50 · search to narrow' : rows.length ? 'Choose one project'
      : typed ? 'No active project matches' : 'No active project yet');
  };
  return async (text:string) => {
    const token = ++seq;
    const typed = text.trim();
    try {
      const result = await call('work_entity.list',{ kind:'project',source_id:RECUED_BUILTIN_SOURCE_ID('project'),
        sync_states:['live'],limit:50,...(typed && { search:typed }) });
      if (token !== seq) return;
      const rows = result.entities.filter((p):p is Project & {_kind:'project'} => p._kind === 'project' && p.state === 'active');
      if (!typed) read = rows;
      show(rows,typed,result.total > 50);
    } catch {
      if (token !== seq) return;
      // A server from before 2026-12-25 still refuses the search: look among the projects already read.
      if (typed && read.length) show(read.filter(p => p.title.toLowerCase().includes(typed.toLowerCase())),typed);
      else error('Couldn’t read your projects. Try again.');
    }
  };
};

export const newMonitor = (kind:MonitorSelection['kind'], origin:AutomationStart|undefined,
  show:Show, button:Button, zone:string, form:HTMLFormElement, call:FlowCall, error:(text:string)=>void, status?:MonitorStatus, guided=false) => {
  const {invoice_senders:senders,routines} = status ?? {};
  const next = button('review-monitor',origin?.monitor?.overdue_once?'Preview emails':'Review',true);
  if (kind === 'protection') {
    const choices = (routines ?? []).map(r=>pick(r.id,r.label)).join('');
    show(monitorNames[kind], choices ? select('routine','Booking routine',pick('','Choose one')+choices)
      + select('repeat','Protect this block',pick('once','Once')+pick('weekly','Every week at these local times'))
      + field('duration','Longest appointment including buffers, in minutes','number','')
      + '<p>Review lets Recued check the selected block’s time and status. The booking routine gets availability only.</p>'
      : '<p>Set up a booking routine in Automation before connecting this block.</p>',choices ? next : '');
  } else if (kind === 'project') {
    show(monitorNames[kind],field('find','Find a Recued project','search','')
      + select('project','Project',pick('','Choose one project'))
      + select('backlog','Tasks already overdue',pick('exclude','Leave them out') + pick('include','Show them once now')),next);
    const search = form.querySelector<HTMLInputElement>('[name=find]')!;
    const list = form.querySelector<HTMLSelectElement>('[name=project]')!;
    const find = projectSearch(call,(rows,first) => {
      const chosen = list.value;
      list.innerHTML = pick('',first) + rows.map(row => pick(row.value,row.label,row.value === chosen)).join('');
    },error);
    search.oninput = () => void find(search.value);
    void find('');
  } else if (kind === 'meeting') {
    show(meetingDraftTitle(origin),field('delay','Minutes after the confirmed end','number',
      String(origin?.monitor?.minutes ?? 10)) + '<p>The next step checks the selected occurrence and its notes.</p>',
      next+(guided && origin?.monitor?.event && status?.can_change_meeting ? button('change-meeting','Choose a different meeting') : ''));
  } else {
    const t = origin?.timing;
    const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
    const single=origin?.monitor?.one_reminder;
    const batch=origin?.monitor?.overdue_once;
    const reminders=origin?.monitor?.reminders;
    const limit=origin?.monitor?.invoice_limit;
    const cutoff=limit?.kind==='daily_until', alert=limit?.kind==='unpaid', window=limit?.kind==='new_overdue';
    const watch=cutoff || alert;
    const once=status?.can_remind_once && senders?.length ? pick('remind_once','Review one payment reminder') : '';
    const overdue=(!origin || batch) && status?.can_preview_overdue && senders?.length
      ? pick('overdue_once','Preview one reminder per overdue invoice') : '';
    if ((single && !once) || (batch && !overdue) || ((reminders || window) && !senders?.length)) {
      show(single?'One payment reminder':'Overdue payment reminders','<p>Check Invoice Book access and connect a mailbox that can send and receive. Leave book-wide reminders off.</p>','');
      return;
    }
    const invoice = kind === 'invoices' ? (single ? '<input type="hidden" name="what" value="remind_once"><p>Check one overdue invoice. Review the email before sending.</p>'
      : batch ? '<input type="hidden" name="what" value="overdue_once"><p>Choose a mailbox to preview separate emails. You decide which ones to send.</p>'
      : reminders ? '<input type="hidden" name="what" value="reminders"><p>'+e(reminderSummary(reminders))+' You approve each email separately.</p>'
      : cutoff ? '<input type="hidden" name="what" value="watch"><p>Check daily through '+e(limit.through)+', then stop even if unpaid. No customer email.</p>'
      : alert ? '<input type="hidden" name="what" value="watch"><p>Check daily until paid. Only you see the alert. No customer email.</p>'
      : window ? '<p>Only invoices that become overdue through '+e(limit.through)+'. Each email needs your approval.</p>'
        +select('what','What do you want?',pick('','Choose a check')+pick('reminders','Review reminders for newly overdue invoices'))
      : select('what','What do you want?',(guided?pick('','Choose a check'):'')+pick('report','Private overdue report')
      + pick('watch','Check specific invoices') + once + overdue + (senders?.length ? pick('reminders','Ask before every customer email') : '')))
      + field('ref','Invoice number','text','')
      + field('refs',watch?'Invoice number from your request':'Invoice numbers, separated by commas','text','')
      + (alert ? field('alert','Flag in Needs you after this many days if still open','number',String(limit.alert_after_days),true)
        : field('alert','Flag in Needs you after this many days, if still open (optional)','number',''))
      + (reminders || window ? '<input type="hidden" name="include" value="'+e(reminders?.include ?? 'future')+'">'
        : select('include','Which invoices?',(guided?pick('','Choose coverage'):'')+pick('fixed','Only those numbers') + pick('future','Only new overdue invoices')
          + pick('both','Those numbers and new overdue invoices')))
      + select('sender','Send from',pick('','Choose a mailbox') + (senders ?? []).map(s=>pick(JSON.stringify([s.desk,s.from]),s.label)).join(''))
      + field('last','Stop after this day','date',window ? limit.through : '',window)
      + (watch || senders?.length ? '' : '<p>For customer reminders, connect a mail automation that reads and sends from the same inbox. Leave book-wide reminders off.</p>') : '';
    const watches = kind === 'commitments' && status?.can_include_watches
      ? '<details data-reply-selection><summary>Include reply watches (optional)</summary>'
        + '<p>Choose up to ten from one mailbox. Show saved status only.</p>'
        + '<div class="check-items"></div><p role="status"></p><button type="button" hidden>Load more watches</button></details>'
      : '';
    show(monitorNames[kind],invoice + watches + select('kind','How often?',watch?pick('daily','Every day'):(guided&&!t?pick('','Choose how often'):'')+pick('once','Once',t?.kind === 'once')
      + pick('daily','Every day',!t ? !guided : t.kind === 'daily') + pick('weekly','Weekly',t?.kind === 'weekly'))
      + select('weekday','Day',(guided&&t?.kind!=='weekly'?pick('','Choose a day'):'')+days.map((d,i) => pick(String(i+1),d,t?.kind === 'weekly' && t.weekday === i+1)).join(''))
      + field('time','Time in ' + zone,'time',cutoff?limit.time ?? '':t?.time ?? (guided?'':'09:00'),alert || (cutoff && !!limit.time))
      + field('date','On this date','date',t?.kind === 'once' ? t.date : '')
      + field('through','Last day, if any','date',t && t.kind !== 'once' ? t.through ?? '' : ''),next);
    watchPicker(form,call);
    const frequency = form.querySelector<HTMLSelectElement>('[name=kind]')!;
    const sync = () => {
      const what = form.querySelector<HTMLSelectElement>('[name=what]')?.value;
      const one=what==='remind_once', list=what==='overdue_once', mail = what === 'reminders' || one || list;
      const submit=form.querySelector<HTMLButtonElement>('[data-check-action=review-monitor]');
      if (submit) submit.textContent=list?'Preview emails':'Review';
      if (kind==='invoices') form.querySelector('[name=alert]')!.closest('label')!.hidden = cutoff || what !== 'watch' || frequency.value !== 'daily';
      const future = form.querySelector<HTMLSelectElement>('[name=include]')?.value === 'future';
      if (kind==='invoices') for (const key of ['ref','refs','sender',...(reminders||window?[]:['include']),'last','kind','time'])
        form.querySelector('[name='+key+']')!.closest('label')!.hidden = key==='ref' ? !one :
          key === 'refs' ? window || one || list || what === 'report' || (mail && future)
          : key === 'kind' || key === 'time' ? window || mail : key==='sender' ? !mail : what!=='reminders';
      for (const key of ['weekday','date','through']) form.querySelector('[name=' + key + ']')!.closest('label')!.hidden =
        !!limit || mail || (key === 'weekday' ? frequency.value !== 'weekly' : key === 'date' ? frequency.value !== 'once' : frequency.value === 'once');
    };
    for (const select of form.querySelectorAll('select')) select.onchange = sync;
    sync();
  }
};

export type PaymentList = {
  desk:string; from:string; checked_at:number; payments:NonNullable<AutomationRehearsalResult['payments']>;
  outcomes:Map<number,string>; selected?:number;
};
export const showPayments=(list:PaymentList, show:Show, button:Button, checked:string)=>{
  const {ready,excluded}=list.payments;
  const rows=ready.map((row,i)=>{
    const result=list.outcomes.get(i);
    // A refreshed individual review may have replaced the preview balance.
    return '<li><strong>'+e(result?row.ref:row.summary)+'</strong>'+(result ? '<p role="status">'+e(result)+'</p>' :
      '<p>To '+e(row.to)+'</p><details><summary>See email</summary><p>From '+e(row.from)+'</p><p>Subject · '+e(row.subject)+
      '</p><p style="white-space:pre-wrap">'+e(row.body)+'</p></details>'+button('review-payment-'+i,'Review '+row.ref))+'</li>';
  }).join('');
  const left=excluded.map(row=>'<li>'+e(row.ref)+' · '+e(row.reason)+'</li>').join('');
  show('Overdue payment reminders','<p>Checked '+e(checked)+'. Only emails you approve individually will go out. No follow-ups.</p>'+
    (rows?'<ol>'+rows+'</ol>':'<p>No reminders are ready.</p>')+
    (left?'<h3>Left out</h3><ul>'+left+'</ul>':''),button('new-payment-list','Check again'));
};

export const monitorInput = (form:HTMLFormElement, kind:MonitorSelection['kind'], origin?:AutomationStart):MonitorSelection => {
  const value = (key:string) => (form.elements.namedItem(key) as HTMLInputElement).value;
  if (kind === 'protection') {
    if (!origin?.monitor?.event || !value('routine') || !value('duration')) throw new Error('Choose a routine and duration.');
    return {kind,event:origin.monitor.event,desk:value('routine'),duration:Number(value('duration')),
      repeat:value('repeat') === 'weekly' ? 'weekly' : 'once'};
  }
  if (kind === 'project') {
    if (!value('project') || form.querySelector<HTMLSelectElement>('[name=project]')?.disabled) throw new Error('Choose a project.');
    return { kind,project_id:value('project'),backlog:value('backlog') === 'include' ? 'include' : 'exclude' };
  }
  if (kind === 'meeting') {
    if (!origin?.monitor?.event || !value('delay')) throw new Error('Choose a meeting and a delay.');
    return {kind,event:origin.monitor.event,minutes:Number(value('delay'))};
  }
  const time = value('time'), end = value('through') ? {through:value('through')} : {};
  const timing:AutomationTiming = value('kind') === 'once' ? {kind:'once',time,date:value('date')}
    : value('kind') === 'weekly' ? {kind:'weekly',weekday:Number(value('weekday')),time,...end} : {kind:'daily',time,...end};
  if (kind === 'invoices') {
    const reminders=origin?.monitor?.reminders;
    const limit=origin?.monitor?.invoice_limit;
    if (limit?.kind==='daily_until') {
      if (!time) throw new Error('Choose a time for the daily check.');
      if (value('what')!=='watch' || value('kind')!=='daily' || value('through') || value('alert') ||
          limit.time!==undefined && time!==limit.time)
        throw new Error('The private check changed. Open the draft again.');
      const ref=value('refs').trim();
      if (!ref || ref.includes(',')) throw new Error('Enter the invoice number from your request.');
      return {kind,action:'watch',refs:[ref],timing:{kind:'daily',time,through:limit.through}};
    }
    if (limit?.kind==='new_overdue' && (value('what')!=='reminders' || value('include')!=='future' ||
        value('last')!==limit.through || value('refs')))
      throw new Error('Choose whether to review reminders for newly overdue invoices.');
    if (limit?.kind==='unpaid' && (value('what')!=='watch' || value('kind')!=='daily' || value('through') ||
        value('time')!==origin?.timing?.time || Number(value('alert'))!==limit.alert_after_days))
      throw new Error('The private check changed. Open the draft again.');
    if (reminders && (value('what')!=='reminders' || value('include')!==reminders.include))
      throw new Error('The invoice choice changed. Open the draft again.');
    if (value('what')==='overdue_once') throw new Error('Preview the invoice list first.');
    if (value('what')==='remind_once') {
      const ref=value('ref').trim();
      if (!ref || !value('sender')) throw new Error('Choose one invoice and a sending mailbox.');
      const [desk,from]=JSON.parse(value('sender')) as [string,string];
      return {kind,action:'remind_once',desk,from,ref};
    }
    const refs = value('refs').split(',').map(r=>r.trim()).filter(Boolean);
    if (value('what')==='watch' && !refs.length) throw new Error('Enter the invoice numbers.');
    if (limit?.kind==='unpaid' && refs.length!==1) throw new Error('Enter the invoice number from your request.');
    if (reminders && reminders.include!=='future' && reminders.count &&
      (refs.length!==reminders.count || new Set(refs).size!==reminders.count))
      throw new Error('Enter exactly '+reminders.count+(reminders.count===1?' invoice number.':' different invoice numbers.'));
    if (value('what') === 'report') return {kind,action:'report',timing};
    if (value('what') === 'watch') return {kind,action:'watch',refs,timing,
      ...(timing.kind === 'daily' && value('alert') && {alert_after_days:Number(value('alert'))})};
    if (!value('sender')) throw new Error('Choose a sending mailbox.');
    if (!value('include')) throw new Error('Choose which invoices to include.');
    if (!refs.length && value('include') !== 'future') throw new Error('Enter the invoice numbers.');
    if (!value('last')) throw new Error('Choose a last day for reminders.');
    const [desk,from] = JSON.parse(value('sender')) as [string,string];
    return {kind,action:'reminders',desk,from,refs:value('include') === 'future' ? [] : refs,
      future:value('include') !== 'fixed',through:value('last')};
  }
  const watches = [...form.querySelectorAll<HTMLInputElement>('input[name=watch]:checked')]
    .map(c=>({id:c.value,revision:Number(c.dataset.revision)}));
  if (watches.length > 10) throw new Error('Choose up to ten reply watches.');
  return {kind,timing,...(watches.length && {watches})};
};

export const monitorResult = (job:AutomationMonitor, when:When) => job.notices.map(n =>
  '<section><h3>' + e(n.headline) + '</h3><p>' + e(when(n.at,job.time_zone)) + '</p><ul>' +
  n.items.map(item => '<li>' + e(item) + '</li>').join('') + '</ul>'
  + (n.link ? '<a href="' + e(n.link) + '">Open source</a>' : '') + '</section>').join('');

export const showMonitor = (job:AutomationMonitor, show:Show, button:Button, when:When) => {
  const pending = job.state === 'review', protects = job.kind === 'protection';
  if (job.one_reminder) {
    const detail={
      review:'Check the recipient, balance and text. Approval sends this email once, with no follow-ups.',
      sent:'The mailbox accepted this email. No follow-up is scheduled.',
      unknown:'I can’t confirm the send. Check Sent mail. Recued will not retry.',
      not_sent:'The email was not sent. Start a new review to try again.',
    }[job.one_reminder];
    show(pending?'Review one email':'Payment reminder','<strong>'+e(job.title)+'</strong>'+
      job.steps.map(s=>'<p style="white-space:pre-wrap">'+e(s)+'</p>').join('')+'<p>'+e(detail)+'</p>',
      pending ? (job.can_activate ? button('send_once','Approve and send once',true) : '')+button('stop','Discard') :
        job.notices.some(n=>!n.seen) ? button('acknowledge','Mark results seen') : '');
    return;
  }
  show(pending ? job.approvals ? 'Review invoice reminders' : 'Review private check' : 'View flow', '<strong>' + e(job.title) + '</strong><ol>'
    + job.steps.map(s => '<li>' + e(s) + '</li>').join('') + '</ol>'
    + (job.next_at ? '<p>Next · ' + e(monitorTime(job,when)) + ' · ' + e(job.time_zone) + '</p>' : '')
    + (pending && job.can_activate === false ? '<p>Activation is unavailable on this server.</p>' : '')
    + monitorResult(job,when),
    (pending ? job.next_at && job.can_activate !== false ? button('activate',protects ? 'Allow time checks and protect' : job.approvals ? 'Start with approval each time' : 'Start private check',true) : '' : job.state === 'active' ? button('pause',protects ? 'Revoke access and hold bookings' : 'Pause')
      : ['held','paused'].includes(job.state) ? button('resume',protects ? 'Allow checks again' : 'Resume') : '')
    + (job.notices.some(n => !n.seen) ? button('acknowledge','Mark results seen') : '')
    + (['ended','stopped'].includes(job.state) ? '' : button('stop',pending ? 'Discard' : protects ? 'Remove protection' : 'Stop')));
};
export const changeMonitor = (job:AutomationMonitor, action:string): MonitorCommand => {
  if (action !== 'send_once' && action !== 'refresh' && action !== 'activate' && action !== 'pause' && action !== 'resume' && action !== 'stop' && action !== 'acknowledge')
    throw new Error('Check the current version.');
  return { id:job.id, revision:job.revision, action };
};
