import { combineAutomationTime, readWorkingDayClosedDates, RECUED_BUILTIN_SOURCE_ID,
  type AutomationEarlierDraft, type AutomationDraftChange, type AutomationStart, type AutomationTaskScope,
  type AutomationTimeChoice } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import type { FlowCall } from './flow-model.js';

export const weekdays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
type Step = 'scope' | 'frequency' | 'weekday' | 'date' | 'time' | 'custom' | 'exceptions' | 'when';
export type Guide = {
  step?: Step;
  ask: (step?:Step)=>void;
  save: (button:HTMLButtonElement,change:AutomationDraftChange)=>void;
  call: FlowCall;
};
type Button = (label:string,run:(b:HTMLButtonElement)=>void,primary?:boolean)=>string;

export function describeChoice(t?:AutomationTimeChoice) {
  if (!t) return 'Choose when to check';
  const repeat = t.kind==='once' ? 'Once'+(t.date?' on '+t.date:'') : t.kind==='daily' ? 'Every day'
    : t.kind==='weekly' ? (t.weekday ? 'Every '+weekdays[t.weekday-1] : 'Weekly') : '';
  return [repeat, t.time ? (repeat?'at ':'') + t.time : '', t.through && 'through '+t.through,
    t.choose_dates ? '· Choose dates to skip' : t.skip_dates?.length ? '· Skip '+t.skip_dates.join(', ') : '']
    .filter(Boolean).join(' ') || 'Choose when to check';
}

const missing = (item:AutomationStart,t:AutomationTimeChoice):Step|undefined =>
  !item.scope ? 'scope' : !t.kind ? 'frequency' : t.kind==='weekly' && !t.weekday ? 'weekday'
    : t.kind==='once' && !t.date ? 'date' : !t.time ? 'time' : t.choose_dates ? 'exceptions' : undefined;

function field(button:HTMLButtonElement,name:string) {
  return button.closest('[data-create-question]')!.querySelector<HTMLInputElement>('[name="'+name+'"]')!;
}

function dates(question:HTMLElement) {
  return question.querySelector<HTMLTextAreaElement>('[name=skips]')!;
}
function readDates(value:string) {
  return readWorkingDayClosedDates(value.split(/[\s,]+/u).filter(Boolean));
}

/** An explicit copy. A calendar edit later cannot change an approved timer.
 * Calendar details stay in the paired browser and never enter a model turn. */
async function calendars(button:HTMLButtonElement,call:FlowCall,through?:string) {
  const host=button.closest<HTMLElement>('[data-create-question]')!;
  const list=host.querySelector<HTMLElement>('[data-calendars]')!;
  const status=host.querySelector<HTMLElement>('[role=status]')!;
  const doc=host.ownerDocument;
  const input=dates(host);
  button.disabled=true;
  list.replaceChildren();
  status.textContent='Looking for working-day calendars…';
  try {
    const result=await call('schedules.list',{});
    if (!host.isConnected) return;
    for (const calendar of result.working_day_calendars ?? []) {
      const available=calendar.closed_dates.filter(d=>!through || d<=through);
      if (!available.length) continue;
      const copy=doc.createElement('button');
      copy.type='button';
      copy.textContent='Copy dates from '+calendar.name+' ('+available.length+')';
      copy.onclick=()=>{
        try {
          input.value=readWorkingDayClosedDates([...new Set([...readDates(input.value),...available])]).join(', ');
          status.textContent='Check the copied dates. Future calendar changes won’t affect this check.';
          input.focus();
        } catch { status.textContent='Check the dates and keep up to 366.'; }
      };
      list.appendChild(copy);
    }
    status.textContent=list.childElementCount ? 'Choose a calendar to copy its closed dates.' : 'No saved dates available. Enter dates below.';
  } catch { status.textContent='Calendars unavailable. You can still enter specific dates.'; }
  finally {button.disabled=false;}
}

export function draftQuestion(item:AutomationStart,zone:string,guide:Guide,button:Button,
  selectTasks:(b:HTMLButtonElement)=>void,previous?:AutomationEarlierDraft):string {
  const t:AutomationTimeChoice=item.timing ?? item.incomplete ?? {};
  const {ask,save}=guide;
  const step=guide.step ?? missing(item,t);
  const choose=(label:string,key:Step)=>button(label,()=>ask(key));
  const apply=(label:string,schedule:AutomationTimeChoice)=>button(label,b=>save(b,{field:'schedule',schedule}));
  const question=(label:string,choices:string,extra='')=>'<section data-create-question tabindex="-1">'+
    '<strong>'+e(label)+'</strong><div class="check-actions">'+choices+'</div>'+extra+
    (guide.step ? button('Back to draft',()=>ask()) : '')+'</section>';
  if (previous) return question('Update the earlier draft or keep a separate check?',
    button('Update draft',b=>save(b,{field:'combine',previous}),true)+
    button('Separate check',b=>save(b,{field:'separate'})),
    '<p>Updating keeps the settings you didn’t change. Neither choice starts a check.</p>');
  if (!step) return '';
  switch (step) {
    case 'scope': {
      const list=(label:string,kind:'open'|'due_week')=>button(label,b=>save(b,{field:'scope',
        scope:{kind,source_id:RECUED_BUILTIN_SOURCE_ID('task')}}));
      return question('Which tasks should I check?',button('Select tasks',selectTasks)+
        list('All open tasks','open')+list('Due that week','due_week'),
        '<p>Open and due lists refresh from Recued. Selected tasks stay fixed.</p>');
    }
    case 'when':
      return question('What would you like to change?',choose('How often','frequency')+
        (t.kind==='weekly'?choose('Weekday','weekday'):t.kind==='once'?choose('Date','date'):'')+
        choose('Time','time')+(t.kind==='weekly'||t.kind==='daily'?choose('End or skip dates','exceptions'):''));
    case 'frequency':
      return question('How often?',(t.choose_dates || t.skip_dates?.length ? '' : apply('Once',combineAutomationTime(t,{kind:'once'})))+
        apply('Every day',combineAutomationTime(t,{kind:'daily'}))+apply('Weekly',combineAutomationTime(t,{kind:'weekly'})));
    case 'weekday':
      return question('Which day?',weekdays.map((day,i)=>apply(day,{...t,weekday:i+1})).join(''));
    case 'date':
      return question('Which date?','<label>Date<input name="draft-date" type="date" value="'+e(t.date ?? '')+'"></label>'+
        button('Use date',b=>save(b,{field:'schedule',schedule:{...t,date:field(b,'draft-date').value}})));
    case 'time':
      return question('What time in '+zone+'?',apply('9 am',{...t,time:'09:00'})+apply('Noon',{...t,time:'12:00'})+
        apply('5 pm',{...t,time:'17:00'})+choose('Other time','custom'));
    case 'custom':
      return question('What time in '+zone+'?','<label>Time<input name="draft-time" type="time" value="'+e(t.time ?? '')+'"></label>'+
        button('Use time',b=>save(b,{field:'schedule',schedule:{...t,time:field(b,'draft-time').value}})));
    case 'exceptions':
      return question('Which dates should I skip?',button('Choose calendar',b=>void calendars(b,guide.call,field(b,'until').value)),
        '<div data-calendars class="check-actions"></div><p role="status"></p>'+
        '<label>Dates to skip (YYYY-MM-DD, separated by commas)<textarea name="skips" rows="2">'+e(t.skip_dates?.join(', ') ?? '')+'</textarea></label>'+
        '<label>Last day, if any<input name="until" type="date" value="'+e(t.through ?? '')+'"></label>'+
        button('Apply dates',b=>{
          const host=b.closest<HTMLElement>('[data-create-question]')!;
          try {
            const skip_dates=readDates(dates(host).value);
            if (t.choose_dates && !skip_dates.length) throw new Error('Choose the dates to skip first.');
            save(b,{field:'schedule',schedule:{...t,choose_dates:undefined,skip_dates,through:field(b,'until').value || undefined}});
          } catch(err) {host.querySelector('[role=status]')!.textContent=(err as Error).message;}
        },true)+(t.choose_dates ? button('Include every date',b=>save(b,{field:'schedule',schedule:{...t,
          choose_dates:undefined,skip_dates:[],through:field(b,'until').value || undefined}})) : ''));
  }
}

export type EarlierTask = {ref:AutomationEarlierDraft;scope?:AutomationTaskScope;
  before:NonNullable<import('@recued/contracts').AutomationReview['previous']>};

/** Ask for missing inputs in the existing mail and monitor editors. Once
 * complete, show the full editable summary before any approval is offered. */
export function guideFields(form:HTMLFormElement, kind:'mail'|'project'|'protection'|'commitments'|'invoices'|'meeting') {
  type Control = HTMLSelectElement | HTMLInputElement;
  const control=(name:string)=>form.elements.namedItem(name) as Control|null;
  const selected=(name:string)=>control(name)?.value ?? '';
  const fields=[...form.querySelectorAll<HTMLElement>('label.check-field')];
  const buttons=[...form.querySelectorAll<HTMLButtonElement>('footer [data-check-action]:not([data-check-action=close])')];
  const help=form.ownerDocument.createElement('div');
  help.className='check-actions guided-choices';
  const ask=(key:string)=>{
    const element=control(key);
    return element && !element.closest('label')?.hidden && !element.value.trim();
  };
  function render() {
    const reminders=kind==='invoices' && selected('what')==='reminders';
    // A text field has no selection event to advance the guide. Keep
    // invoice numbers and the last day together after the menu choices.
    const required=kind==='invoices' && (selected('what')==='remind_once' || selected('what')==='overdue_once') ? [] :
      kind==='mail'?['recipient','date','time']:kind==='project'?['project']:
      kind==='protection'?['routine','duration']:kind==='meeting'?['delay']:
      reminders?['what','sender','include']:
      ['what','kind','date','weekday','time'];
    const key=required.find(ask);
    const input=key && control(key);
    const waiting=input && input.closest('label');
    for (const label of fields) {
      const alsoNeeded=key==='project' && label.contains(control('find'));
      label.toggleAttribute('data-later',!!waiting && label!==waiting && !alsoNeeded);
    }
    for (const b of buttons) b.hidden=!!waiting;
    form.querySelector('[data-reply-selection]')?.toggleAttribute('data-later',!!waiting);
    help.replaceChildren();
    if (!input || !waiting) return;
    waiting.after(help);
    function quick(label:string,value:string) {
      const b=form.ownerDocument.createElement('button');
      b.type='button';
      b.textContent=label;
      b.onclick=()=>{
        const element=control(key!)!;
        element.value=value;
        element.dispatchEvent(new Event('input',{bubbles:true}));
        element.dispatchEvent(new Event('change',{bubbles:true}));
        form.querySelector<Control>('.check-field:not([hidden]):not([data-later]) :is(input,select)')?.focus();
      };
      help.appendChild(b);
    }
    if (key==='time') {
      quick('9 am','09:00');quick('Noon','12:00');quick('5 pm','17:00');
    }
    if (input instanceof HTMLSelectElement && input.options.length<=5 && key!=='project')
      for (const option of input.options) if (option.value) quick(option.text,option.value);
  }
  // Listeners live on the controls so editing a checked monitor restores
  // the original behavior without affecting a different review.
  for (const label of fields) label.addEventListener('change',render);
  render();
}
