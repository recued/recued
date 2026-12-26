import { combineAutomationTime, PLAYBOOK_TEMPLATES, type PlaybookTemplate, type AutomationTimeChoice } from '@recued/contracts';
import type { AutomationMonitor, AutomationReview, AutomationStart,
  AutomationStatus, AutomationTaskScope, AutomationTiming, AutomationWatch } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import type { FlowCall } from './flow-model.js';
import { meetingDraftTitle, monitorNames, monitorTime, reminderSummary } from './monitor-review.js';

import { describeChoice, draftQuestion, weekdays, type Guide, type EarlierTask as Earlier } from './chat-creation.js';
import { taskListRefresh } from './review-language.js';
import { templatesHref } from './playbook-template-model.js';
export const schedule = (t: AutomationTiming) => t.kind === 'once' ? 'Once on ' + t.date + ' at ' + t.time
  : (t.kind === 'daily' ? 'Every day' : 'Every ' + weekdays[t.weekday - 1]) + ' at ' + t.time
    + (t.through ? ' through ' + t.through + ' inclusive' : ' until you pause or stop')
    + (t.skip_dates?.length ? ' · Skip '+t.skip_dates.join(', ') : '');
export const time = (at: number, zone: string) => new Intl.DateTimeFormat(undefined,
  { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(at);
export const labels = {
  active: 'On', paused: 'Paused', held: 'Needs you', ended: 'Finished', stopped: 'Stopped',
};
export const rows = (tasks: AutomationReview['proof']['tasks']) => tasks.length
  ? '<ul>' + tasks.map(task => '<li>' + e(task.title) + ' · <strong>' + (task.status === 'unknown' ? 'Unverified' :
    task.status === 'done' ? 'Done' : 'Open') + '</strong></li>').join('') + '</ul>' : '<p>No matching tasks.</p>';
const listText = (kind?:AutomationTaskScope['kind']) => kind === 'open' ? 'All open Recued tasks'
  : kind === 'due_week' ? 'Open tasks due that week, Monday through Sunday'
  : kind === 'selected' ? 'Only the selected tasks' : 'Choose which tasks to check';
const line = (name:string,text:string,edit?:string) => '<li class="flow-line">'
  + (edit ? '<span class="flow-step">'+edit+'</span>' : name ? '<strong>'+e(name)+'</strong>' : '')+e(text)+'</li>';
const sequence = (html:string) => '<ol class="flow-sequence">'+html+'</ol>';
const when = (t:AutomationTiming|undefined,zone:string,choice?:AutomationTimeChoice) =>
  t ? schedule(t)+' · '+zone : describeChoice(choice)+(choice?.time?' · '+zone:'');
const taskSummary = (scope:AutomationTaskScope|undefined,t:AutomationTiming|undefined,zone:string,source?:string,
  steps?:{when?:string;scope?:string;result?:string;incomplete?:AutomationTimeChoice}) =>
  sequence(line('When',when(t,zone,steps?.incomplete),steps?.when)+line('Check',listText(scope?.kind)
    +(scope?.kind === 'selected' ? ' ('+scope.ids.length+'). New tasks stay out.' : scope && t ? '. '+taskListRefresh(t) : '')
    +(source && scope?.kind==='selected' ? ' Source · '+source : ''),steps?.scope)+
    line('Result','A private list in Today'+(scope && scope.kind!=='selected'?', even when empty.':'.')+' Unverified tasks go to Needs you.',steps?.result))
  +'<p>Read only. No messages or edits.</p>';

export function previousTask(data:AutomationStatus, session:string|null, previous:string|undefined, start:AutomationStart):Earlier|undefined {
  previous=start.reply_to ?? previous;
  if (start.saved_report || start.separate || !previous || !session || start.kind !== 'request' || start.reply || start.monitor) return;
  const same = (x:{message_id?:string;session_id?:string}) => x.message_id===previous && x.session_id===session;
  const review = data.reviews.find(r=>!r.saved_report && same(r));
  const prior = data.starts.find(s=>same(s)&&s.kind==='request'&&!s.monitor&&!s.reply&&!s.saved_report);
  if ((!review && !prior) || review?.needs_schedule_review || prior?.needs_schedule_review) return;
  const scope = review?.request.scope ?? prior?.scope;
  const timing = review?.request.timing ?? prior?.timing;
  return { scope, ref:review ? {review:{id:review.id,revision:review.revision}}
    : {start_id:prior!.id,...(prior!.revision && {revision:prior!.revision})},
    before:{zone:review?.request.time_zone ?? data.zone,...(scope && {list:scope.kind}),...(timing && {timing}),
      incomplete:prior?.incomplete, different_list:!!start.scope && JSON.stringify(scope)!==JSON.stringify(start.scope)} };
}

// This check only chooses how to display a merged proposal. The server
// validates it again before storing any change or issuing a review.
function hasTime(t?:AutomationTimeChoice):t is AutomationTiming {
  return !!t?.time && !t.choose_dates && (t.kind==='daily' ||
    t.kind==='weekly' && !!t.weekday || t.kind==='once' && !!t.date);
}

export function changes(before:AutomationReview['previous'],scope:AutomationTaskScope|undefined,
  timing:AutomationTiming|undefined,zone:string,comparison=false,incomplete?:AutomationTimeChoice) {
  if (!before) return '';
  const oldTime=when(before.timing,before.zone,before.incomplete),newTime=when(timing,zone,incomplete);
  const edits:string[]=[];
  if (oldTime!==newTime && (comparison || before.timing)) {
    const a=before.timing,b=timing;
    const sameRepeat=a&&b&&a.kind===b.kind&&a.kind!=='once'&&b.kind!=='once'&&
      before.zone===zone&&a.through===b.through&&JSON.stringify(a.skip_dates)===JSON.stringify(b.skip_dates);
    if (sameRepeat&&a.kind==='weekly'&&b.kind==='weekly'&&a.time===b.time)
      edits.push(weekdays[a.weekday-1]+' → '+weekdays[b.weekday-1]);
    else if (sameRepeat&&(a.kind==='daily'||b.kind==='weekly'&&a.weekday===b.weekday))
      edits.push(a.time+' → '+b.time);
    else edits.push(oldTime+' → '+newTime);
  }
  if (before.different_list && (comparison || before.list)) edits.push(before.list==='selected'&&scope?.kind==='selected'
    ? 'The selected tasks changed. Check the new list.' : listText(before.list)+' → '+listText(scope?.kind));
  return edits.length ? '<div class="flow-changes"><strong>'+(comparison?'Compared with the previous draft':'What changed')+
    '</strong>'+edits.map(edit=>'<p>'+e(edit)+'</p>').join('')+'</div>' : '';
}

export function previousChoice(earlier:Earlier) {
  return '<label class="check-field">Earlier draft · '+e(listText(earlier.before.list))+' · '+
    e(when(earlier.before.timing,earlier.before.zone,earlier.before.incomplete))+'<select name="previous-draft">'+
    '<option value="">Choose what to do with the earlier draft</option><option value="replace">Replace the earlier draft</option>'+
    '<option value="keep">Keep both drafts</option></select></label>';
}

const outline: Record<AutomationMonitor['kind'],string> = {
  project:'Choose one project and whether to include tasks already overdue. Show new overdue tasks in Today.',
  meeting:'Check the selected meeting’s notes for possible commitments. Skip a cancelled meeting.',
  protection:'Choose a booking routine and duration. It gets availability only. Existing appointments stay in place.',
  invoices:'Choose a private report, specific invoices or reminders where available. Customer emails require separate approval.',
  commitments:'Check your open commitments. Choose whether to include any saved reply watches.',
};
export function monitorExample(job:AutomationMonitor){
  // Explain a branch without creating a notice, checking a calendar or starting a reminder.
  const condition:Record<AutomationMonitor['kind'],string>={
    project:'If a task in this project becomes overdue, you get a private update. A task in a subproject stays out.',
    meeting:'If this meeting is cancelled, the check is skipped. No commitment is created.',
    protection:'An appointment that overlaps the protected time is left out of available slots. Other booking routines are unchanged.',
    commitments:'A promise you made and a promise someone made to you appear in separate groups.',
    invoices:job.approvals?'An eligible reminder waits for your approval. Declining it sends nothing.':
      'You see a private update for the reviewed invoices. No customer is contacted.',
  };
  return '<strong>Example only</strong><p>'+e(condition[job.kind])+'</p><p>Nothing was run or approved.</p>';
}
export const sampleBox = '<div class="flow-sample" role="status" tabindex="-1" data-flow-sample></div>';
export async function taskExample(call:FlowCall,scope:AutomationTaskScope,zone:string,review?:AutomationReview) {
  const proof=await call('ai_automation.request.check',{action:'check_tasks',scope,destination:'today'});
  if (proof.verdict!=='ready_for_review') throw new Error(proof.message);
  if (review && proof.revision!==review.proof.revision) throw new Error('The tasks changed. Edit and review the current list before turning this on.');
  return '<strong>Sample for Today</strong><p>'+e(proof.source)+' · '+e(time(proof.checked_at,zone))+'</p>'+
    rows(proof.tasks)+'<p>Based on the current list. A later check can differ. Nothing was scheduled, sent or saved in Today.</p>';
}
type Bind = (label:string,fn:(b:HTMLButtonElement)=>void,primary?:boolean)=>string;
type Actions = {
  bind: Bind;
  guide?:Guide;
  changeMeeting?: (b:HTMLButtonElement)=>void;
  open: (b:HTMLButtonElement,mode?:'edit'|'preview'|'pick'|'when'|'scope')=>void;
  preview: (b:HTMLButtonElement,scope:AutomationTaskScope,review?:AutomationReview)=>void;
  chat?: (b:HTMLButtonElement)=>void;
  refresh: ()=>void;
};
export type FlowItem = AutomationStart | AutomationMonitor | AutomationReview | AutomationWatch;
export function chatFlow(item:FlowItem,zone:string,actions:Actions,earlier?:Earlier) {
  const {bind,open,preview,chat,refresh,guide}=actions;
  const suggest=(kind?:PlaybookTemplate)=>kind
    ? '<a class="flow-playbook" href="'+e(templatesHref('preview',kind))+'">Preview playbook · '+e(PLAYBOOK_TEMPLATES[kind])+'</a>' : '';
  const card=(title:string,status:string,body:string,controls:string) =>
    '<article class="chat-flow" aria-label="Automation flow"><div class="flow-heading"><strong>'+e(title)+
    '</strong><span class="flow-state">'+e(status)+'</span></div>'+body+sampleBox+
    '<div class="check-actions">'+controls+'</div><p role="alert"></p></article>';
  const changeMeeting=actions.changeMeeting?bind('Choose a different meeting',actions.changeMeeting):'';
  const ask=chat?bind('Change in Chat',chat):'';
  if ('state' in item) {
    const pending=item.state==='review';
    const next=item.next_at ? '<p>Next · '+e(monitorTime(item,time))+' · '+e(item.time_zone)+'</p>' : '';
    const latest=item.notices[0];
    return card(item.title,item.state==='review'?'Awaiting review':labels[item.state],
      sequence(item.steps.map(step=>line('',step)).join(''))+next+
      (latest?'<p class="flow-details">'+e(latest.headline)+' · '+e(time(latest.at,item.time_zone))+'</p>':''),
      bind(pending?'Review':'View flow',open,true)+(pending ? item.can_rehearse?bind('Try it',b=>open(b,'preview')):'' : bind('Refresh',refresh))+changeMeeting);
  }
  if ('status' in item) {
    if (item.status==='review') {
      const r=item.request;
      if (item.saved_report) return card('One extra report','Awaiting approval',
        taskSummary(r.scope,r.timing,r.time_zone,item.proof.source)+'<p>The weekly schedule stays the same.</p>',
        bind('Review task check',open,true)+bind('Try it',b=>preview(b,r.scope,item)));
      return card('Task check',item.needs_schedule_review?'Check schedule':'Awaiting approval',changes(item.previous,r.scope,r.timing,r.time_zone)
        +taskSummary(r.scope,r.timing,r.time_zone,item.proof.source,{
          when:bind('When',b=>open(b,'when')),scope:bind('Check',b=>open(b,'scope')),
          result:bind('Result',b=>preview(b,r.scope,item))})
        +'<p>Next · '+e(time(item.next_at,r.time_zone))+'</p>',
        bind('Review task check',open,true)+bind('Try it',b=>preview(b,r.scope,item))+bind('Edit',b=>open(b,'edit'))+ask);
    }
    const j=item,r=j.request;
    return card('Task check',labels[j.status],(j.restricted ? '<p>'+e(j.source)+'</p>' :
      taskSummary(r.scope,r.timing,r.time_zone,j.source))+
      (j.next_at?'<p>Next · '+e(time(j.next_at,r.time_zone))+'</p>':'')+
      (j.last&&!j.restricted?'<details class="flow-details"><summary>Last check · '+e(time(j.last.checked_at,r.time_zone))+
        '</summary>'+(j.last.issue?'<p>'+e(j.last.issue)+'</p>':'')+(j.last.tasks.length || !j.last.issue ? rows(j.last.tasks) : '')+'</details>':''),
      bind('View flow',open,true)+bind('Refresh',refresh));
  }
  if (item.saved_report) return card('One extra report','Draft',
    '<p>Choose a weekly task report and a date. Keep the saved time and task filter.</p>',bind('Choose report',open,true));
  if (item.monitor?.one_reminder) return card('One payment reminder','Draft',
    '<p>Choose one invoice and mailbox to see the exact email. Nothing has been sent.</p>',bind('Choose invoice',open,true));
  if (item.monitor?.overdue_once) return card('Overdue payment reminders','Draft',
    '<p>Check Invoice Book now. See who would get an email, then decide about each one.</p>',bind('Preview overdue invoices',open,true));
  if (item.monitor?.reminders) return card('Invoice reminders','Draft',
    '<p>'+e(reminderSummary(item.monitor.reminders))+' You approve each email separately.</p>',bind('Review reminders',open,true));
  const limit=item.monitor?.invoice_limit;
  if (limit?.kind==='daily_until') return card('Private invoice check','Draft',sequence(
    line('When',limit.time?when(item.timing,zone):'Choose a time each day through '+limit.through)+
    line('Stop','After the last day, even if unpaid. No customer email.')),
    bind(limit.time?'Review check':'Choose time',open,true));
  if (limit?.kind==='unpaid') return card('Private invoice check','Draft',sequence(
    line('When',when(item.timing,zone)+' until paid')+line('Alert','Flag for you after '+limit.alert_after_days+
      (limit.alert_after_days===1?' day':' days')+' if still open. No customer email.')),bind('Review check',open,true));
  if (limit?.kind==='new_overdue') return card('New overdue invoices','Draft',
    '<p>Through '+e(limit.through)+'. Choose whether to prepare reminders. You approve each email separately.</p>',bind('Review options',open,true));
  if (item.reply) {
    const r=item.reply;
    return card(r.existing?'Reply watch':'Draft if no reply',r.existing?'Existing watch':'Draft',
      sequence(line('When',r.existing?time(r.existing.at,zone)+' · '+zone:when(item.timing,zone))+
        line('Check',r.subject+' · '+r.mailbox)+line('Result',r.existing?.automated?'Your mailbox automation follows up.':
          r.existing?'Open the watch in Mail to see who it tracks and what happens next.':
          'A reply from the chosen person stops the watch. Otherwise prepare one draft for your review.')),
      bind(r.existing?'View reply watch':'Review draft-only watch',open,true)+(r.existing?'':suggest('outreach')));
  }
  if (item.monitor) {
    const {kind,minutes}=item.monitor;
    const title=kind==='meeting'?meetingDraftTitle(item):monitorNames[kind];
    return card(title,'Draft',sequence(line('When',kind==='meeting'&&minutes!==undefined?
      minutes+(minutes===1?' minute':' minutes')+' after the confirmed end':item.timing?when(item.timing,zone):'Choose the details in review')+
      line('What happens',outline[kind])),bind(monitorNames[kind],open,true)+changeMeeting+
        suggest(kind==='invoices'?'invoices':kind==='commitments'?'errands':kind==='protection'?'booking':undefined));
  }
  if (item.needs_schedule_review && !item.incomplete?.choose_dates) return card('Task check','Check schedule',
    taskSummary(item.scope,item.timing,zone,item.selected_source,{incomplete:item.incomplete}),
    bind('Check schedule',b=>open(b,'edit'),true));
  const before=earlier?.before;
  const combined=before && combineAutomationTime(before.timing ?? before.incomplete ?? {},item.timing ?? item.incomplete ?? {});
  const scope=item.scope ?? (item.selection_needed && earlier?.scope?.kind!=='selected' ? undefined : earlier?.scope);
  const ready=!!(item.scope && item.timing && !earlier);
  const editing=guide && !earlier;
  const steps={
    incomplete:combined ?? item.incomplete,
    ...(editing && {
      when:bind('When',()=>guide.ask('when')),
      scope:bind('Check',()=>guide.ask('scope')),
      result:scope ? bind('Result',b=>preview(b,scope)) : undefined,
    }),
  };
  const question=guide ? draftQuestion(item,zone,guide,bind,b=>open(b,'pick'),earlier?.ref) : '';
  const timing=combined ? (hasTime(combined) ? combined : undefined) : item.timing;
  const advanced=!guide || (!item.incomplete?.choose_dates && (!earlier || (!item.reply_to && !!item.timing && !!item.scope)));
  return card('Task check',earlier?'Proposed change':ready?'Ready for review':'Draft',
    changes(before ?? item.previous,scope,timing,zone,!!before,steps.incomplete)+
    question+taskSummary(scope,timing,zone,item.selected_source,steps),
    (ready?bind('Review check',b=>open(b,'preview'),true):'')+
    (item.scope&&!earlier?bind('Try it',b=>preview(b,item.scope!)):'')+
    (advanced ? bind('Choose tasks and time',open,!guide&&!ready) : '')+ask);
}
