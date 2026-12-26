import { combineAutomationTime, type AutomationTimeChoice, type AutomationTiming } from '@recued/contracts';
import { clockOnly, recurringWeekday } from './chat-clarification.js';
import { parseChatProposal, proposalReviewText, type ChatProposal } from './chat-proposal.js';
import { localDay, shiftDay } from './check-capability.js';
import { nextCheck } from './resolve-request.js';

/** Only the paired server can supply this. Never infer a list, a prior time
 * or an answer reference from Chat text. */
export interface TaskScheduleSource {
  answer: string;
  version: string;
  zone: string;
  scope: 'open' | 'due_week';
  // A completed report has no schedule to carry over.
  timing?: AutomationTiming;
}

const checkTime = 'Which exact date and time should I use for this task check? Nothing has been scheduled.';
const checkList = 'Open the earlier task list and check its settings before choosing a new time. Nothing has been scheduled.';
const question = (text:string) => ({ text, proposal:undefined });

/** A complete edit to a single private check. Anything beyond the small
 * grammar (including extra requests, alternatives and quotes) stays in Chat. */
export function taskScheduleChange(owner:string, zone:string, at:number,
  read:()=>TaskScheduleSource | null | undefined, allowed:(scope:ChatProposal['scope'])=>boolean) {
  const text=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ').replace(/[.!]$/u,'');
  const request=/^(?:please )?(move|shift|change|make|do|repeat|run) (it|this|that|the (?:one-off|check|report|time))(?: to)? (.+)$/u.exec(text);
  if (!request) return;
  const [,verb,subject,rest]=request;
  // A comment about the list can only confirm the current filter.
  // Monday to Sunday is the only supported due-week window.
  const qualifier=/[.,]? (?:keep the same (?:list|tasks)|(?:use|for) (?:that week|the week (?:starting monday|ending sunday|that (?:starts|ends) then)))$/u.exec(rest!);
  const when=rest!.slice(0,qualifier?.index);
  const parts=/^(?:(?!at )(.+?) )?(?:at )?(\d{1,2}(?::\d\d)?(?: ?[ap]m)?)(?: instead)?$/u.exec(when);
  if (!parts) return;
  const [,prefix,clock]=parts;
  const date=prefix && /^\d{4}-\d\d-\d\d$/u.test(prefix) ? prefix : undefined;
  const daily=prefix==='daily' || prefix==='every day' || prefix==='each day';
  const day=prefix && /^(?:(every|each) )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/u.exec(prefix);
  if (prefix && !date && !daily && !day) return;
  const repeat=daily || day?.[1]!==undefined;
  if (['do','repeat','run'].includes(verb!) && !repeat) return;
  const weekday=day ? recurringWeekday('every '+day[2]) : undefined;
  if (day && !weekday) return;

  let prior:TaskScheduleSource | null | undefined;
  try { prior=read(); } catch { return question(checkList); }
  if (prior===undefined) return; // No task context. This could refer to other work.
  if (!prior || !allowed(prior.scope)) return question(checkList);
  if (zone!==prior.zone) return question('Which time zone should this check use? Nothing has been scheduled.');
  const time=clockOnly(clock!);
  if (!time) return question(checkTime);
  const note=qualifier?.[0];
  if (note?.includes('week') && (prior.scope!=='due_week' ||
      note.endsWith('starts then') && weekday!==1 || note.endsWith('ends then') && weekday!==7))
    return question(checkList);

  const before=prior.timing;
  if (subject==='the one-off' && before?.kind!=='once') return question(checkList);
  let change:AutomationTimeChoice;
  if (repeat) {
    change=weekday ? {kind:'weekly',weekday,time} : {kind:'daily',time};
  } else if (!before) {
    return question('How often should I repeat this task report? Nothing has been scheduled.');
  } else if (date) {
    if (before.kind!=='once') return question(checkTime);
    change={date,time};
  } else if (weekday && before.kind==='once') {
    const today=localDay(at,zone);
    // Avoid guessing between today and next week or moving a distant
    // one-off into the coming week without an explicit date.
    const offset=(weekday-new Date(today+'T00:00:00Z').getUTCDay()+7)%7;
    if (!offset || before.date>shiftDay(today,7)) return question(checkTime);
    change={date:shiftDay(today,offset),time};
  } else if (weekday) {
    if (before.kind!=='weekly') return question(checkTime);
    change={weekday,time};
  } else {
    change={time};
  }
  // Use the same merge as View flow. Changing just the time preserves
  // the day, end date and exclusions. Only explicit recurrence can repeat.
  const timing=combineAutomationTime(before ?? {},change);
  const proposal=parseChatProposal({instruction:owner,scope:prior.scope,timing},owner);
  if (!proposal?.timing || nextCheck(proposal.timing,zone,at)===null) return question(checkTime);
  return {proposal:{...proposal,schedule_source:{answer:prior.answer,version:prior.version}},
    text:proposalReviewText(proposal,false,zone)};
}
