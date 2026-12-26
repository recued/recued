import { priorInvoiceReport } from './chat-report-text.js';
import type { InvoiceReminderCoverage, InvoiceWatchLimit } from '@recued/contracts';
import { shiftDay } from './check-capability.js';
import { lastDay } from './chat-clarification.js';

// Only the owner can choose the scope of a follow-up. A reference already
// visible in this conversation is useful in a question. It is never proof
// of an open balance, permission to read a record or a prefilled selection.
const coverage = 'Should I include current overdue invoices, future overdue invoices, or both?';
const which = 'Which invoice do you mean?';
const missing = 'Which invoice numbers do you mean? Please check the list in Invoice Book.';
const counts = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const count = (s:string) => /^\d{1,3}$/u.test(s) ? Number(s) : counts.indexOf(s.toLowerCase());
const normal = (s:string) => s.toLowerCase().replace(/\s+/gu,' ').trim();

// Only complete instructions may constrain a review. In particular, the
// day of an alert and the first day without a check have different roles.
type InvoiceWatchRequest = {limit:InvoiceWatchLimit; ref?:string; time?:string};
export function invoiceWatchLimit(owner:string,today:string,selection?:string):InvoiceWatchRequest|undefined {
  const text=normal(owner).replace(/^please /u,'').replace(/[.!]$/u,'');
  const request=owner.replace(/\s+/gu,' ').trim().replace(/^please /iu,'').replace(/[.!]$/u,'');
  // A clock is relevant only when the owner just selected it for
  // this exact invoice. An unrelated time in the history cannot fill it.
  const cutoff=/^(?:check|monitor|watch) (?:invoice ([a-z0-9-]+)|(inv[-#/]\d+)) (?:daily|every day)(?:[.,] (?:stop|end)(?: checking| checks)? after| through) (?:this )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d\d-\d\d)(?: even if (?:it is|it['’]s) (?:still )?(?:open|unpaid))?$/iu.exec(request);
  if (cutoff) {
    const ref=cutoff[1] ?? cutoff[2]!, through=lastDay(cutoff[3]!.toLowerCase(),today);
    if (!/\d/u.test(ref) || !through || through<=today) return;
    const picked=/^I (?:selected|picked) ((?:[01]\d|2[0-3]):[0-5]\d) for invoice ([\w#/-]{1,48})\.?$/u.exec(selection?.trim() ?? '');
    const time=picked?.[2]===ref ? picked[1] : undefined;
    return {ref,limit:{kind:'daily_until',through,...(time && {time})}};
  }
  const alert=/^(?:check|monitor|watch) (?:invoice ([a-z0-9-]+)|(inv[-#/]\d+)) (?:daily|every day) at ([01]?\d|2[0-3])(?::([0-5]\d))?(?: ?(am|pm))? until (?:it is |it['’]s )?paid[.,] (?:tell|alert|notify|flag|warn) me if (?:it is|it['’]s) (?:still )?(?:open|unpaid) after (\w+) (day|week)s?$/iu.exec(request);
  if (alert) {
    const ref=alert[1] ?? alert[2]!, hour=Number(alert[3]), meridiem=alert[5]?.toLowerCase();
    if (!/\d/u.test(ref) || (meridiem && (hour<1 || hour>12))) return;
    const h=meridiem ? hour%12+(meridiem==='pm'?12:0) : hour;
    const time=String(h).padStart(2,'0')+':'+(alert[4] ?? '00');
    const days=count(alert[6]!)*(alert[7]!.toLowerCase()==='week'?7:1);
    if (days>=1 && days<=365) return {ref,time,limit:{kind:'unpaid',alert_after_days:days}};
  }
  const window=/^(?:watch|look out) for (?:newly overdue invoices|invoices that become overdue) through (?:the )?end of (?:this|the) month(?:[.,] stop (?:all )?(?:checks|checking) on ([a-z]+) (\d{1,2}))?$/u.exec(text);
  if (!window) return;
  const next=new Date(today+'T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth()+1,1);
  if (window[1] && (Number(window[2])!==1 ||
    window[1]!==next.toLocaleString('en',{month:'long',timeZone:'UTC'}).toLowerCase())) return;
  return {limit:{kind:'new_overdue',through:shiftDay(next.toISOString().slice(0,10),-1)}};
}

// A complete reminder request can constrain a review, never select records.
// A watch alone, one round for today's backlog, an exception or a separate
// instruction must not imply permission to prepare recurring emails.
function selectedInvoices(words:string,include:'fixed'|'both'):InvoiceReminderCoverage|undefined {
  if (/^this (?:one )?invoice$/u.test(words)) return {include,count:1};
  const chosen=/^(?:these|those|the selected)(?: (\w+))?(?: invoices?)?$/u.exec(words);
  if (!chosen || !chosen[1] && !/ invoices?$/u.test(words)) return;
  if (!chosen[1] || /^invoices?$/u.test(chosen[1])) return {include};
  const n=count(chosen[1]);
  if (n>0 && n<=100) return {include,count:n};
}
const newlyOverdue=/^(?:(?:any |each |every |an )?invoice that (?:becomes|goes|falls)|(?:all )?invoices (?:that|as they) (?:become|go|fall)) (?:overdue|past due)(?: later)?$/u;
function futureInvoices(words:string) {
  return newlyOverdue.test(words) || /^(?:(?:all|any) )?newly (?:overdue|past due) invoices$/u.test(words);
}
export function invoiceReminderCoverage(owner:string):InvoiceReminderCoverage|undefined {
  if (owner.length>2000 || !/reminder/iu.test(owner)) return;
  const text=normal(owner).replace(/^(?:(?:can|could|would) you |please )+/u,'').replace(/[.!?]+$/u,'')
    .replace(/[.,] (?:please )?ask (?:me )?before (?:each|every) email$/u,'');
  const watch=/^(?:watch|monitor) (.+ invoices?) until paid[.,] prepare (?:payment )?reminders(?: on the remaining (?:standard )?dates)?$/u.exec(text);
  if (watch) return selectedInvoices(watch[1]!,'fixed');
  const future=text.replace(/[.,] (?:leave (?:existing|already|currently) overdue invoices alone|(?:skip|exclude|ignore) (?:existing|already|currently) overdue invoices)$/u,'');
  const event=future.replace(/,? (?:please )?prepare a (?:payment )?reminder$/u,'')
    .replace(/^prepare (?:a )?(?:payment )?reminders? /u,'');
  if (event!==future && /^(?:when|whenever|each time) (?:an|any) invoice (?:becomes|goes|falls) (?:overdue|past due)$/u.test(event))
    return {include:'future'};
  const request=/^prepare (?:a )?(?:payment )?reminders? for (.+)$/u.exec(future);
  if (!request) return;
  const target=request[1]!;
  if (futureInvoices(target.replace(/^(?:only |just )| only$/gu,''))) return {include:'future'};
  if (future!==text) return;
  const parts=target.split(/ and | plus /u);
  if (parts.length===2 && futureInvoices(parts[1]!)) return selectedInvoices(parts[0]!,'both');
}

// Accept a complete, bounded list or none at all. Never reproduce arbitrary
// prose, addresses, payment details, links, duplicates or part of a report.
function references(values:string[], size:number) {
  if (size<1 || size>100 || values.length!==size || new Set(values.map(normal)).size!==size) return [];
  return values.every(ref=>/^[\p{L}\p{N}][\p{L}\p{N}_/-]{0,47}$/u.test(ref) && /\p{N}/u.test(ref)) ? values : [];
}

function earlierList(previous:string, customer?:string) {
  if (previous.length>32000) return [];
  const [header,...rows]=previous.split('\n');
  // The report from Invoice Book may or may not include the customer
  // column. A missing name is never a match for a targeted question.
  const report=priorInvoiceReport(header!);
  if (report) {
    const fields=rows.map(row=>row.split(' · '));
    if (fields.some(row=>(row.length!==4 && row.length!==5) || row.at(-3)!==report.open)) return [];
    const all=references(fields.map(row=>row[0]!),report.count);
    return customer ? all.filter((_,i)=>fields[i]!.length===5 && normal(fields[i]![1]!)===normal(customer)) : all;
  }
  // A short conversational list, with an explicit count and subject.
  const list=customer
    ? /^(.{1,80}?) has (\w+) (?:open|overdue|unpaid) invoices?[.,:]\s+(.+)$/iu.exec(previous)
    : /^(Invoice Book) (?:currently )?(?:shows|lists|has) (\w+) (?:overdue|past due) invoices?[.,:]\s+(.+)$/iu.exec(previous);
  if (!list || customer && normal(list[1]!)!==normal(customer)) return [];
  return references(list[3]!.replace(/\.$/u,'').split(/,\s*(?:and )?|\s+and\s+/iu),count(list[2]!));
}

const label = (refs:string[]) => refs.length ? 'Earlier list ('+refs.length+') · '+refs.join(', ')+'\n' : '';
const ask = (question:string, refs:string[]=[], hint=question) => ({question:label(refs)+question, hint});
const current = 'For just the invoices listed above, ';
const future = 'For invoices that become overdue later, ';
const both = 'For both current and future overdue invoices, ';
const next = (scope:string) => scope+'would you like a private check, drafts, or emails to review one at a time?';
const single = /^Which invoice for [\p{L}’'-]+(?: [\p{L}’'-]+){0,2} do you mean\?$/u;
const confirmation = /^(?:yes|yeah|yep|ok(?:ay)?|sure|please|go ahead|do (?:it|that)|send (?:them|it)|sí|好|是|はい)(?:,? (?:please|go ahead|do (?:it|that)))?$/u;
const method = 'Would you like a private report on the invoices, unsent drafts, or reminders for customers? Each email needs your approval.';
const privateMethod = 'Would you like a private report on the balances or unsent drafts? Neither option contacts customers.';
const reportScope = 'Which invoices should the private report cover? Do you want it here now or on a schedule?';
const draftDetails = 'Which invoice is the draft for, and what should the unsent draft say?';
const delegate = /^(?:you (?:choose|decide|pick)(?: how)?|your (?:call|choice)|up to you|use your judge?ment)$/u;
function noContact(words:string) {
  return /^(?:no (?:customer |client )?(?:contact|emails?|messages?|reminders?)|keep (?:it|this) private)$/u.test(words)
    || /^(?:don['’]t|do not|never|without) (?:contact(?:ing)?|bother(?:ing)?|email(?:ing)?|messag(?:e|ing)|remind(?:ing)?)(?: (?:anyone|anybody|them|(?:the )?(?:clients|customers)))?$/u.test(words)
    || /^(?:don['’]t send|do not send|never send|without sending)(?: (?:anything|(?:any )?(?:emails?|messages?|reminders?)))?$/u.test(words);
}

// The owner can delegate how to follow up without choosing between
// private work and customer contact. Recognize only a whole handoff.
// An explicit lookup, draft, recipient or separate request keeps its path.
function chooseMethod(text:string) {
  const parts=text.split(/[.!?,;]+|\b(?:but|and)\b| (?=without )/u)
    .map(p=>p.trim().replace(/^please /u,'')).filter(Boolean);
  const requests=parts.filter(p=>!delegate.test(p) && !noContact(p));
  if (requests.length!==1) return;
  const match=/^(?:follow[ -]?up (?:on|with|about)|chase(?: up)?|go after|handle|take care of) (.+)$/u.exec(requests[0]!);
  if (!match) return;
  const subject=match[1]!.replace(/^(?:all (?:of )?)?(?:(?:my|our|the|those|these|any|a|an) )?/u,'')
    .replace(/^(?:clients|customers) (?:with|who have) /u,'');
  const item=subject.replace(/ (?:in|from) invoice book$/u,'');
  // "Late ones" needs the named book. "Handle payments" on its own
  // could be about paying someone rather than collecting an invoice.
  if (!/^(?:(?:late|old|outstanding|open|unpaid|overdue|past[- ]due) )?(?:invoices?|balances?)$/u.test(item)
    && !/^(?:late|outstanding|overdue|past[- ]due) payments?$/u.test(item)
    && !(item!==subject && /^(?:late|old|overdue|unpaid|outstanding) ones?$/u.test(item))) return;
  return ask(parts.some(noContact) ? privateMethod : method);
}

function answerToMethod(words:string,previous:string) {
  const choice=words.replace(/^(?:i['’]d like |i want |just |only )?(?:an? |the )?/u,'');
  if (/^(?:private )?report$/u.test(choice)) return ask(reportScope);
  if (/^(?:unsent )?drafts?$/u.test(choice)) return ask(draftDetails);
  if (/^(?:customer )?(?:reminders?|emails?)$/u.test(choice))
    return ask(previous===privateMethod ? privateMethod : coverage);
  if (/^(?:both|either|all|(?:first|second|last) one)$/u.test(choice)) return ask(previous);
}

// Match only a complete question we show, in the immediately preceding
// assistant row. A match can veto a call, never enable one. There is no
// implicit "yes" to a choice between three options.
function answerToList(reply:string, previous:string) {
  const words=normal(reply);
  const [line,question,...rest]=previous.split('\n');
  if (rest.length) return;
  const header=/^Earlier list \((\d+)\) · (.+)$/u.exec(line!);
  const refs=header ? references(header[2]!.split(', '),Number(header[1])) : [];
  const asked=question ?? line;
  if (!asked || previous!==label(refs)+asked) return;
  const stage=[current,future,both].find(scope=>asked===next(scope));
  const targeted=single.test(asked) || asked===missing;
  const choosing=previous===method || previous===privateMethod;
  const details=previous===reportScope || previous===draftDetails;
  if (asked!==coverage && !stage && !targeted && !choosing && !details) return;
  const repeat=()=>ask(asked,refs,targeted ? which : asked);
  if (confirmation.test(words) || delegate.test(words)) return repeat();
  if (/^(?:no|neither|cancel|never mind|stop|don['’]t)$/u.test(words))
    return ask('This reply didn’t start a follow-up. Check Automation to stop any earlier routine.');
  if (noContact(words)) return ask(privateMethod);
  if (choosing) return answerToMethod(words,previous);
  if (details) return;
  // When there was no usable list, the owner can still name the invoice.
  // Keep their spelling. Do not silently substitute another number or let
  // a list answer pick several matches for one customer.
  const supplied=reply.split(/,\s*|\s+and\s+/iu);
  const numbers=references(supplied,supplied.length);
  if (numbers.length) {
    if (single.test(asked) && numbers.length>1) return repeat();
    if (refs.length ? numbers.some(r=>!refs.includes(r)) : numbers.some(r=>!/\p{L}/u.test(r))) return repeat();
    return ask(next(current),numbers);
  }
  if (targeted) {
    if (/^(?:both|all|(?:the )?(?:first|second|other|last) one|emails?|reminders?|drafts?|private check|watch)$/u.test(words)) return repeat();
    return;
  }
  const fixed=/^(?:(?:just|only) )?(?:these|those|the current|current|existing)(?: (\w+))?(?: invoices)?(?: only)?$/u.exec(words);
  if (fixed) {
    if (!refs.length) return ask(missing);
    if (fixed[1] && !['ones','invoices','only'].includes(fixed[1]) && count(fixed[1])!==refs.length) return repeat();
    return ask(next(current),refs);
  }
  if (/^(?:only |just )?(?:new|future|later)(?: ones| invoices)?(?: only)?$/u.test(words)) return ask(next(future));
  if (words==='both') return stage ? repeat() : ask(next(both),refs);
  if (!/^(?:the |just )?(?:drafts?|private check|watch|emails?|reminders?)(?: please)?$/u.test(words)) return;
  if (!stage) return ask(coverage,refs);
  if (/draft/u.test(words)) return ask('Check the invoice details in Invoice Book first. What should the unsent draft say?',refs);
  if (/check|watch/u.test(words)) return ask(stage===current
    ? 'In Automation, open Invoice Book and choose Check specific invoices. Enter the numbers and choose a time for the check.'
    : 'A private overdue report checks the whole list each time. Would that cover what you need?',refs);
  const choice=stage===current ? 'Only those numbers' : stage===future ? 'Only new overdue invoices' : 'Those numbers and new overdue invoices';
  return ask('In Automation, open Invoice Book and choose Ask before every customer email. Select “'+choice+'”. Check the sender and last day. Review each email separately.',refs);
}

export function invoiceClarification(owner:string, previous='') {
  const words=owner.trim().replace(/[.!?。！？]+$/u,'').replace(/^(?:(?:could|can|would) you |please )+/iu,'').replace(/,? please$/iu,'');
  const text=normal(words);
  if (/^(?:follow[ -]?up (?:on|with)|chase|go after) (?:all (?:of )?)?(?:(?:the|my|our) )?(?:overdue|past[- ]due) invoices$/u.test(text))
    return ask(coverage,earlierList(previous));
  const named=/^(?:follow[ -]?up with|chase) ([\p{L}’'-]+(?: [\p{L}’'-]+){0,2}) until (?:he|she|they|the client|the customer) pays?$/iu.exec(words);
  if (named) {
    const name=named[1]!;
    const refs=earlierList(previous,name);
    return ask('Which invoice for '+name+' do you mean?',refs,which);
  }
  return chooseMethod(text) ?? (previous && previous.length<=6000 ? answerToList(words,previous) : undefined);
}
