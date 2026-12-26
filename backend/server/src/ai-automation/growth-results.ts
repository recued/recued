import { randomUUID } from 'node:crypto';
import {
  growthChannels, growthMetrics, growthResults, growthSite, type GrowthDesk, type GrowthProfile, type GrowthReport, type GrowthResult,
  type GrowthResultInput,
} from '@recued/contracts';
import { localDay, shiftDay } from './check-capability.js';
import { fields } from './resolve-request.js';
import { invalid, link, text } from './growth-sources.js';
import { capacity } from './growth-daily.js';

export function recordResult(d:GrowthDesk,p:GrowthProfile,now:number,x:GrowthResultInput,corrects?:string) {
  fields(x,['kind','work','date','note','url']);
  const today=localDay(now,p.zone);
  if(typeof x.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||!Number.isFinite(Date.parse(x.date))||
    shiftDay(x.date,0)!==x.date||x.date>today) return invalid('Choose a valid day up to today.');
  if(typeof x.kind!=='string'||!Object.hasOwn(growthResults,x.kind)) return invalid('Choose a result.');
  const w=d.work.find(w=>w.id===x.work);
  if(x.work!==undefined && !w?.route) return invalid('Choose a contribution with a destination.');
  if(!w && !['reply','invitation','inquiry','placement'].includes(x.kind))
    return invalid('Choose the related action.');
  const rows=d.results??=[];
  const existing=rows.find(e=>e.id===corrects);
  if(corrects!==undefined && (!existing || existing.work!==x.work || (existing.kind==='action')!==(x.kind==='action')))
    return invalid('Correct the original action or result.');
  const action=rows.find(r=>r.work===x.work && r.kind==='action');
  if(w && x.kind==='action') {
    if(action && action!==existing) return invalid('This action is already recorded.');
    if(d.form?.receipts.some(r=>r.work===w.id && localDay(r.at,p.zone)<x.date))
      return invalid('A linked form submission predates this action. Check the date or remove the attribution.');
    if(rows.some(r=>r.work===w.id && r.kind!=='action' && r.kind!=='pending' && r.date<x.date))
      return invalid('An outcome predates this action. Check the dates.');
  } else if(w && x.kind!=='pending' && (!action||action.date>x.date)) {
    return invalid('Record the original action and check its date first.');
  }
  const target=p.review?.success;
  const metric=x.kind!=='milestone'?undefined:existing?.metric??(target?.kind==='milestone'?target.label:undefined);
  if(x.kind==='milestone' && !metric) return invalid('Choose a custom result in Setup first.');
  const row:GrowthResult={...(metric&&{metric}),id:existing?.id??randomUUID(),kind:x.kind,date:x.date,recorded:now,
    note:text(x.note,350,'a short note'),...(w&&{work:w.id}),...(x.url!==undefined&&{url:link(x.url)})};
  if(existing) rows.splice(rows.indexOf(existing),1);
  rows.unshift(row);
  if(!w) return;
  if(x.kind==='optout'){
    const site=growthSite(w.route!.url);
    if(!d.blocked.includes(site)) d.blocked.push(site);
  }
  if(x.kind==='action'||x.kind==='pending') {
    if(!existing&&!w.closed) w.due=now+(x.kind==='pending'?1:3)*86400000;
  } else delete w.due;
  if(x.kind==='decline'||x.kind==='optout') w.closed=now;
}

export function reports(d:GrowthDesk,p:GrowthProfile,now:number) {
  const today=localDay(now,p.zone);
  const results=d.results??[];
  const byWork=new Map(d.work.map(w=>[w.id,w]));
  const acted=new Set(results.filter(r=>r.kind==='action').map(r=>r.work));
  const reports=[7,30].map((days):GrowthReport=>{
    const since=shiftDay(today,1-days);
    const rows=new Map<string,GrowthReport['rows'][number]>();
    const counted=new Set<string>();
    for(const event of results) {
      if(event.date<since || event.date>today || (event.kind==='pending' && acted.has(event.work))) continue;
      const dest=event.work?byWork.get(event.work)?.route:undefined;
      const site=dest&&growthSite(dest.url);
      const name=dest?(site!.includes('/')?dest.name:site)+' · '+growthChannels[dest.channel]:'Unassigned';
      const row=rows.get(name)??{name,counts:{},events:[] as string[]};
      rows.set(name,row);
      row.events.push(event.id);
      const id=(event.work??event.id)+':'+event.kind;
      if(counted.has(id)) continue;
      counted.add(id);
      row.counts[event.kind]=(row.counts[event.kind]??0)+1;
    }
    return {days,since,rows:[...rows.values()]};
  });
  const recent=reports[0]!.rows;
  const adviceText=recent.some(r=>r.counts.pending)?'Verify uncertain sends in the original service before following up.':
    recent.some(r=>r.counts.invitation)?'Review the invitation and confirm the editor’s rules before preparing a follow-up.':
    recent.some(r=>r.counts.reply || r.counts.inquiry)?'Review the questions behind your replies and inquiries for a useful follow-up example.':
    recent.some(r=>r.counts.action)?'Check the original conversations for replies before choosing another venue.':
    'Choose one useful contribution with a verified destination and proof.';
  const goal=p.review?.success;
  if(!goal) return {today,reports,adviceText};
  const {week}=capacity(d,p,now);
  const counted=new Set(results.filter(e=>e.work && acted.has(e.work) && e.date>=week && e.date<=today &&
    e.kind===goal.kind && e.metric===goal.label).map(e=>e.work));
  const progress={...goal,label:goal.label??growthMetrics[goal.kind],count:counted.size};
  return {today,reports,adviceText,progress};
}
