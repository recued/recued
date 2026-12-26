import { aiAutomationPaymentReminderEmail, parseQualifiedWorkEntityId, RECUED_BUILTIN_SOURCE_ID } from '@recued/contracts';
import { localDay, shiftDay } from './check-capability.js';
import { nextCheck } from './resolve-request.js';

// These are private words for the owner to copy. Only an adjacent, single
// owner selection can supply text. It never establishes a balance, grants
// a read, chooses a recipient or links the reminder to a record.
function draft(words:string,previous:string) {
  const ref=/^(?:please )?(?:draft|write) (?:a )?(?:payment )?reminder for (?:invoice )?([\w-]{1,48})[.!]?(?: (?:leave|keep) it here(?: for me)?[.!]?)?$/iu.exec(words)?.[1];
  if (!ref) return;
  const row=/^I (?:selected|picked) (?:invoice )?([\w-]{1,48}) for ([\p{L}][\p{L} ’'-]{0,79}), ([A-Z]{3}) (\d{1,10}(?:\.\d{1,2})?) due (\d{1,2}) ([A-Za-z]+) (\d{4})\.?$/u.exec(previous);
  if (!row || row[1]!==ref || !/\d/u.test(ref) || !Number(row[4])) return;
  const month=months.findIndex(m=>m===row[6]!.toLowerCase())+1;
  if (!month || !Intl.supportedValuesOf('currency').includes(row[3]!) ||
    new Intl.NumberFormat('en',{style:'currency',currency:row[3]!}).resolvedOptions().maximumFractionDigits!==2) return;
  const due_on=row[7]+'-'+String(month).padStart(2,'0')+'-'+row[5]!.padStart(2,'0');
  const note=aiAutomationPaymentReminderEmail({reminder:1,facts:{
    ref,client_name:row[2]!,currency:row[3]!,outstanding:row[4]!,due_on,
  }});
  return note && note.subject+'\n\n'+note.body;
}
const months=Array.from({length:12},(_,i)=>new Intl.DateTimeFormat('en',{timeZone:'UTC',month:'long'})
  .format(Date.UTC(2000,i,1)).toLowerCase());

function subject(words:string,previous:string) {
  const ref=/^to check (?:invoice )?([\w-]{1,48})$/iu.exec(words)?.[1];
  if (ref && /^I (?:selected|picked) invoice ([\w-]{1,48})\.?$/u.exec(previous)?.[1]===ref) return 'Check '+ref;
  const name=/^about (?:the )?([\p{L}\p{N} ’'-]{3,80})$/iu.exec(words)?.[1];
  const task=name && /^I (?:selected|picked) ([\p{L}\p{N} ’'-]{1,96}) in Recued tasks\. (\S+)$/u.exec(previous);
  if (!task) return;
  const key=parseQualifiedWorkEntityId(task[2]!);
  if (key?.kind!=='task' || key.identity!=='local' || key.source_id!==RECUED_BUILTIN_SOURCE_ID('task')) return;
  const title=task[1]!.toLowerCase();
  if (title===name.toLowerCase() || title.endsWith(' the '+name.toLowerCase())) return task[1];
}

export function privateReminderText(owner:string,previous:string|undefined,zone:string,at:number) {
  if (!previous || previous.length>400) return;
  const words=owner.trim();
  const request=/^(?:please )?(today|tomorrow) at (1[0-2]|0?[1-9])(?::([0-5]\d))? ?(am|pm),? remind me (.+?)[.!]?$/iu.exec(words);
  if (!request) return draft(words,previous);
  const title=subject(request[5]!,previous);
  if (!title) return;
  const hour=Number(request[2])%12+(request[4]!.toLowerCase()==='pm' ? 12 : 0);
  const time=String(hour).padStart(2,'0')+':'+(request[3] ?? '00');
  const date=shiftDay(localDay(at,zone),request[1]!.toLowerCase()==='today' ? 0 : 1);
  const due=nextCheck({kind:'once',date,time},zone,at);
  if (due===null) return 'That local time is past, missing or occurs twice. What other date and time should the reminder use?';
  const day=new Intl.DateTimeFormat('en-GB',{timeZone:zone,day:'numeric',month:'long',year:'numeric'}).format(due);
  const clock=new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit',hour12:true}).format(due);
  const label=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longGeneric'})
    .formatToParts(due).find(part=>part.type==='timeZoneName')?.value;
  const location=label?.replace(/ Time$/u,'') || zone;
  return 'Would you like to save a private one-time reminder in Reminders on '+day+' at '+clock+' '+location+' for “'+title+'”?';
}
