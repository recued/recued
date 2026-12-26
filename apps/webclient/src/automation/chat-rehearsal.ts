import type { AutomationMonitor, AutomationReplyChoice, AutomationStart, AutomationRehearsalInput } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { monitorExample, time } from './chat-flow.js';
import type { FlowCall } from './flow-model.js';

export function replyChoice(form:HTMLFormElement, start:AutomationStart, zone:string):AutomationReplyChoice {
  const field=(name:string)=>(form.elements.namedItem(name) as HTMLInputElement).value;
  const recipient=field('recipient'),date=field('date'),when=field('time');
  if (!recipient || !date || !when) throw new Error('Choose one recipient, date and time.');
  return {start_id:start.id,recipient,time_zone:zone,timing:{kind:'once',date,time:when}};
}

async function sample(call:FlowCall,input:AutomationRehearsalInput) {
  const result=await call('ai_automation.request.rehearse',input);
  const checked=time(result.checked_at,result.time_zone)+' · '+result.time_zone;
  return '<strong>Rehearsal · '+e(result.heading)+'</strong><p>Checked '+e(checked)+'</p>'+
    (result.items.length ? '<ul>'+result.items.map(s=>'<li>'+e(s)+'</li>').join('')+'</ul>' : '')+
    '<p>'+e(result.detail)+'</p><p>Nothing started or sent. The result can change before the check runs.</p>';
}

// Older servers can explain a branch but cannot verify current data.
// Never replace a failed read with a successful-looking example.
export function monitorSample(call:FlowCall,job:AutomationMonitor,live:boolean) {
  return live ? sample(call,{kind:'monitor',review:{id:job.id,revision:job.revision}}) : monitorExample(job);
}

export function replySample(call:FlowCall,form:HTMLFormElement,start:AutomationStart,zone:string,live:boolean) {
  const choice=replyChoice(form,start,zone);
  if (live) return sample(call,{kind:'reply',choice});
  return '<strong>Example only</strong><p>If '+e(choice.recipient)+' has not replied by '+
    e(choice.timing.date)+' at '+e(choice.timing.time)+' · '+e(zone)+', prepare one reply to them about “'+
    e(start.reply!.subject)+'”. Otherwise stop.</p><p>No watch started. No draft saved or sent.</p>';
}
