import type Database from 'better-sqlite3';
import { RpcError, type OutcomeComparison, type OutcomeRequest, type OutcomeMeasure, type OutcomePeriod } from '@recued/contracts';

const day=86_400_000;
type Version={id:string;at:number;setup:number};
type Event={at:number;kind:string;playbook:string|null;status:string|null;booked:number;unconfirmed:number|null};
type Action={outcome:string|null;decision:string;decided_at:number;settled_at:number|null;corrected_at:number|null;tool_name:string};
const outcome=(row?:Event)=>{
  if (!row) return;
  if (row.booked && row.status!=='no_show' && row.playbook==='booking') return 'Booking confirmed';
  if (row.booked && row.status!=='no_show' && row.playbook==='hiring') return 'Interview booked';
  if (row.status==='paid' && row.playbook==='getting_paid') return 'Invoice paid';
  if (row.status==='resolved' && !row.unconfirmed && row.playbook==='support') return 'Resolution confirmed';
  if (row.status==='delivered' && (row.playbook==='order'||row.playbook==='store_order')) return 'Delivered';
  if (row.status==='replied' && row.playbook==='outreach') return 'Reply received';
  if (row.status==='paid' && row.playbook==='errand') return 'Bill paid';
  if (row.status==='done' && row.playbook==='tenant_request') return 'Repair completed';
};
const measure=(items:[string,number][],mode:'count'|'mean'|'first'='count'):OutcomeMeasure=>{
  const cases=[...new Set(items.map(i=>i[0]))];
  const total=items.reduce((sum,i)=>sum+i[1],0);
  if (mode==='first') {
    const item=items.sort((a,b)=>a[1]-b[1])[0];
    return {value:item?.[1]??null,samples:item?1:0,cases:item?[item[0]]:[]};
  }
  return {value:mode==='count'?total:items.length?total/items.length:null,samples:items.length,cases};
};

/** Equal duration, half-open windows. Only cases opened and observed under that version.
 * Pending or out-of-window decisions never borrow an outcome from a later period. */
export function outcomeReport(db:Database.Database,r:OutcomeRequest,now:number):OutcomeComparison {
  const id=r.automation_id;
  const versions=db.prepare('SELECT id,at,setup FROM ai_playbook_versions WHERE dish_id=? ORDER BY seq DESC LIMIT 51')
    .all(id) as Version[];
  const current=versions[0];
  const other=r.compare?versions.findIndex(v=>v.id===r.compare):1;
  if (!current || current.id!==r.version || other<1 || (r.compare && !versions[other]) || ![7,30].includes(r.days))
    throw new RpcError('conflict','The version changed. Refresh and compare again.',409);
  const available=Math.max(0,now-current.at);
  const cap=r.days*day;
  const previous=versions[other];
  const end=versions[other-1]!.at;
  const length=previous ? Math.max(0,Math.min(available,end-previous.at,cap)) : Math.min(available,cap);
  const cases=db.prepare(`SELECT c.case_id FROM ai_automation_cases c JOIN ai_playbook_events e
    ON e.case_id=c.case_id AND e.kind='opened' AND e.version=? WHERE c.dish_id=? AND c.created_at>=? AND c.created_at<?
    ORDER BY c.created_at DESC,c.case_id LIMIT 501`);
  const events=db.prepare(`SELECT at,kind,playbook,status,booked,unconfirmed FROM ai_playbook_events
    WHERE case_id=? AND version=? AND at>=? AND at<? ORDER BY at,seq`);
  const actions=db.prepare(`SELECT tool_name,decision,outcome,decided_at,settled_at,corrected_at FROM ai_automation_actions
    WHERE case_id=? AND decided_at>=? AND decided_at<?`);
  const firstApproval=db.prepare(`SELECT a.case_id,a.settled_at FROM ai_automation_actions a JOIN ai_playbook_events e
    ON e.case_id=a.case_id AND e.kind='opened' AND e.version=?
    WHERE a.dish_id=? AND a.outcome IN ('approved','edited') AND a.settled_at>=? AND a.settled_at<?
    ORDER BY a.settled_at ASC LIMIT 1`);
  const period=(v:Version,from:number,until:number):OutcomePeriod=>{
    const rows=cases.all(v.id,id,from,until) as {case_id:string}[];
    const sampled:string[]=[],missing:string[]=[];
    const results=new Map<string,string[]>();
    type Samples=[string,number][];
    const confirmed:Samples=[],waiting:Samples=[],handled:Samples=[],unresolved:Samples=[],interventions:Samples=[],corrections:Samples=[];
    for (const row of rows.slice(0,500)) {
      const key=row.case_id;
      const history=events.all(key,v.id,from,until) as Event[];
      const last=history.filter(e=>e.kind==='step'||e.kind==='opened').at(-1);
      sampled.push(key);
      const label=outcome(last);
      if (label) {
        confirmed.push([key,1]);
        const group=results.get(label)??[];
        group.push(key);
        results.set(label,group);
      } else missing.push(key);
      let blocked:number|undefined,waitingSince:number|undefined;
      for (const event of history) {
        if (event.kind==='blocked') blocked??=event.at;
        if (blocked!==undefined && (event.kind==='replied'||event.booked)) {
          handled.push([key,event.at-blocked]);
          blocked=undefined;
        }
        if (event.kind==='awaiting') waitingSince=event.at;
        if (event.kind==='received') {
          if (waitingSince!==undefined) waiting.push([key,event.at-waitingSince]);
          waitingSince=undefined;
          // A newer request cancels the offer for the earlier one.
          blocked=undefined;
        }
        if (event.kind==='closed' || event.kind==='take_over' || event.booked) {
          blocked=undefined;
          waitingSince=undefined;
        }
        if (event.kind==='take_over'||event.kind==='hand_back') interventions.push([key,1]);
        if (event.kind==='day'||event.kind==='two_days') {interventions.push([key,1]);corrections.push([key,1]);}
        if (event.kind==='afternoons') corrections.push([key,1]);
      }
      let pending=false;
      for (const a of actions.all(key,from,until) as Action[]) {
        const decided=a.settled_at!==null && a.settled_at<until;
        if (a.decision==='ask' && !decided) pending=true;
        if (decided && (a.outcome==='approved'||a.outcome==='edited'||a.outcome==='denied')) {
          interventions.push([key,1]);
          if (a.outcome!=='approved') corrections.push([key,1]);
          if (a.decision==='ask' && (a.tool_name!=='case.reply' || !history.some(e=>e.kind==='blocked')))
            handled.push([key,a.settled_at!-a.decided_at]);
        }
        if (a.corrected_at!==null && a.corrected_at<until) {corrections.push([key,1]);interventions.push([key,1]);}
      }
      if (pending || blocked!==undefined || (waitingSince!==undefined && !label)) unresolved.push([key,1]);
    }
    const first=v.setup && from===v.at ? firstApproval.get(v.id,id,v.at,until) as {case_id:string;settled_at:number}|undefined:undefined;
    return {version:v.id,from,until,sampled,missing,limited:rows.length>500,
      confirmed:measure(confirmed),waiting:measure(waiting,'mean'),handled:measure(handled,'mean'),unresolved:measure(unresolved),
      intervention:measure(interventions),correction:measure(corrections),
      timeToApproval:measure(first?[[first.case_id,first.settled_at-v.at]]:[],'first'),
      actionsPerOutcome:{value:confirmed.length?interventions.length/confirmed.length:null,samples:confirmed.length,
        cases:[...new Set([...confirmed,...interventions].map(item=>item[0]))]},
      results:Array.from(results,([label,cases])=>({label,cases}))};
  };
  const beforeTracking=(db.prepare(`SELECT count(*) n FROM ai_automation_cases c WHERE dish_id=?
    AND NOT EXISTS(SELECT 1 FROM ai_playbook_events e WHERE e.case_id=c.case_id AND e.kind='opened' AND e.version IS NOT NULL)`)
    .get(id) as {n:number}).n;
  const prior=previous && length>0 ? period(previous,end-length,end) :
    !previous && available>=2*cap ? period(current,now-2*cap,now-cap):undefined;
  return {current:period(current,now-(length||Math.min(available,cap)),now),...(prior && {prior}),beforeTracking};
}
