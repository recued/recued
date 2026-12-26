import type Database from 'better-sqlite3';
import {
  RpcError, zoneOffsetMsAt, aiAutomationCanBook, aiAutomationPlaybookPickOf, switchedOverAiAutomation,
  type ChatCalendarRefInput, type AutomationMonitor, type MonitorSelection,
} from '@recued/contracts';
import type { AiAutomationDish } from './ai-automation-service.js';
import { automationRevision, localDay } from './check-capability.js';
import { fields, reference } from './resolve-request.js';

export type Protection = Extract<MonitorSelection,{kind:'protection'}>;
export type ProtectedInterval = {identity:string; start:number; end:number};
const fail = (text:string):never => { throw new RpcError('resource_changed',text,409); };
export const readProtection = (raw:unknown):Protection => {
  const {event,desk,repeat,duration} = fields(raw,['kind','event','desk','repeat','duration']);
  const {slug,record_id} = fields(event,['slug','record_id']);
  if ((repeat !== 'weekly' && repeat !== 'once') || typeof duration !== 'number'
    || !Number.isSafeInteger(duration) || duration < 1 || duration > 1440)
    return fail('Choose how often and the longest appointment in minutes.');
  return {kind:'protection',event:{slug:reference(slug),record_id:reference(record_id)},desk:reference(desk),repeat,duration};
};
const ms = 60_000;
const wall = (at:number,zone:string) => new Date(at+zoneOffsetMsAt(at,zone));
const minute = (at:number,zone:string) => wall(at,zone).toISOString().slice(11,16);
const weekday = (at:number,zone:string) => wall(at,zone).getUTCDay();

/** The owner supplies a maximum duration including buffers. For a repeated
 * block compare wall minutes, including both readings of a repeated hour. */
export const overlapsPrivateTime = (s:Protection,b:ProtectedInterval,at:number,zone:string) => {
  const end = at + s.duration*ms;
  if (s.repeat === 'once') return at < b.end && end > b.start;
  const first = minute(b.start,zone), last = minute(b.end,zone), day = weekday(b.start,zone);
  const crosses = (x:number,y:number) => weekday(x,zone) === day && minute(x,zone)<last && minute(y,zone)>=first;
  const lastMs = end-1;
  if (zoneOffsetMsAt(at,zone) === zoneOffsetMsAt(lastMs,zone)) {
    if (localDay(at,zone) === localDay(lastMs,zone)) return crosses(at,lastMs);
    return weekday(at,zone)===day && minute(at,zone)<last || weekday(lastMs,zone)===day && minute(lastMs,zone)>=first;
  }
  for (let i = at-at%ms;i<end;i+=ms) if (crosses(i,i)) return true;
  return false;
};

type Routines = {dishes:()=>readonly AiAutomationDish[]; name:(id:string)=>string|undefined};
export type ProtectedRead = (ref:ChatCalendarRefInput,at:number)=>ProtectedInterval;
export const createProtectedTime = (db:Database.Database,interval?:ProtectedRead) => {
  // Keep only opaque keys outside the encrypted private check. No business
  // record, model argument or customer message carries the personal reason.
  db.exec(`CREATE TABLE IF NOT EXISTS automation_protected_time(job TEXT PRIMARY KEY,desk TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS automation_protected_desk ON automation_protected_time(desk);`);
  let routines:Routines|undefined;
  let evaluate:((job:string,desk:string,at:number)=>boolean)|undefined;
  const list = () => (routines?.dishes() ?? []).flatMap(dish=>{
    const settings = switchedOverAiAutomation(dish);
    const booking = settings?.booking;
    if (!settings || !booking || !aiAutomationCanBook(aiAutomationPlaybookPickOf(settings)) || dish.enabled === false
      || settings.paused || settings.hiring) return [];
    const id = dish.dish_id;
    return [{id,label:(routines?.name(id) || id) + ' · ' + booking.app + ' · ' + booking.event_type,
      stamp:automationRevision([dish.recipe_id,booking])}];
  });
  const lookup = (s:Protection,zone:string,at:number) => {
    const target = list().find(r=>r.id===s.desk);
    if (!interval || !target) return fail('Check this calendar and booking routine.');
    const b = interval(s.event,at);
    if (b.start%ms || b.end%ms || b.start >= b.end || localDay(b.start,zone) !== localDay(b.end,zone)
      || zoneOffsetMsAt(b.start,zone)!==zoneOffsetMsAt(b.end,zone))
      return fail('Choose a block within one day, in whole minutes.');
    return {target,b,stamp:automationRevision([target.stamp,b.identity,b.start,b.end,zone])};
  };
  const review = (s:Protection,v:AutomationMonitor,at:number,show?:import('./chat-rehearsal.js').ShowSample) => {
    const zone = v.time_zone;
    const {target,b,stamp} = lookup(s,zone,at);
    if (s.repeat === 'once' && b.end <= at) return fail('Choose a future block.');
    const rows = db.prepare(`SELECT case_id,updated_at,json_extract(life,'$.booking.start') AS start
      FROM ai_automation_cases WHERE dish_id=? AND state='open' AND json_valid(life)
      AND json_extract(life,'$.playbook')='booking' ORDER BY case_id`).all(s.desk) as
      {case_id:string;updated_at:number;start:number|null}[];
    const booked = rows.filter(row=>row.start && row.start>=at && overlapsPrivateTime(s,b,row.start,zone));
    const pending = rows.filter(row=>!row.start);
    const day = localDay(b.start,zone);
    const repeat = s.repeat === 'once' ? day :
      'Every ' + ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][weekday(b.start,zone)];
    v.title = 'Protect time · ' + target.label;
    v.next_at = at+ms;
    v.steps = [repeat + ' · ' + minute(b.start,zone) + ' to ' + minute(b.end,zone) + ' · ' + zone +
      (s.repeat==='weekly' ? ' using the block on ' + day + '.' : '.'),
      'Read only the selected event’s time and status. Your routine sees availability only.',
      'Check before offering, booking or moving a time. Treat each appointment as up to ' + s.duration + ' minutes including buffers.',
      pending.length + (pending.length===1 ? ' open request' : ' open requests') + ' will be checked. ' +
        booked.length + (booked.length===1 ? ' existing booking' : ' existing bookings') + ' may overlap. Existing appointments stay in place.',
      ...booked.slice(0,25).map(r=>'Existing booking · ' + localDay(r.start!,zone) + ' ' + minute(r.start!,zone)),
      'If access is revoked or the block changes, hold new bookings until you review. Removing protection releases this restriction.'];
    show?.({
      heading:'Availability in '+target.label,
      items:[repeat+' · '+minute(b.start,zone)+' to '+minute(b.end,zone)+' · '+zone,
        ...booked.map(r=>'Possible overlap · '+localDay(r.start!,zone)+' '+minute(r.start!,zone))],
      detail:pending.length+' open requests would be checked against this block. '+booked.length+
        ' existing bookings may overlap. No time was blocked or moved.',
    });
    return {stamp,proof:[stamp,rows]};
  };
  const allow = (desk:string,at:number) => {
    try {
      const ids = db.prepare('SELECT job FROM automation_protected_time WHERE desk=?').pluck().all(desk) as string[];
      return ids.every(id=>evaluate?.(id,desk,at)===true);
    } catch {return false;}
  };
  return { review,lookup,allow,
    available:()=>!!interval,
    choices:()=>list().map(({id,label})=>({id,label})),
    register:(r:Routines)=>{ routines=r; },
    checkWith:(fn:NonNullable<typeof evaluate>)=>{evaluate=fn;},
    start:(id:string,desk:string)=>{db.prepare('INSERT INTO automation_protected_time VALUES (?,?)').run(id,desk);},
    remove:(id:string)=>{db.prepare('DELETE FROM automation_protected_time WHERE job=?').run(id);},
  };
};
export type ProtectedTime = ReturnType<typeof createProtectedTime>;
