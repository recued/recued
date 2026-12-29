import { randomUUID } from 'node:crypto';
import {
  growthChannels, growthMetrics, growthReplyDraft, growthReplyUses, growthResults, growthSite, type GrowthDesk, type GrowthProfile, type GrowthReport, type GrowthResult,
  type GrowthResultInput,
} from '@recued/contracts';
import { localDay, shiftDay } from './check-capability.js';
import { fields } from './resolve-request.js';
import { invalid, link, text } from './growth-sources.js';
import { capacity } from './growth-daily.js';

export function recordResult(d:GrowthDesk,p:GrowthProfile,now:number,x:GrowthResultInput,corrects?:string) {
  fields(x,['kind','work','date','note','url','replyUse']);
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
  if(corrects!==undefined && (!existing || existing.work!==x.work || (existing.kind==='action')!==(x.kind==='action') ||
      (existing.kind==='skipped')!==(x.kind==='skipped')))
    return invalid('Correct the original action or result.');
  const replyUse=x.replyUse===undefined?existing?.replyUse:x.replyUse;
  if(replyUse!==undefined && (x.kind!=='action' || typeof replyUse!=='string' || !Object.hasOwn(growthReplyUses,replyUse) ||
      (replyUse==='as_written' && w?.draft?.author==='owner')))
    return invalid('Choose how you used the suggested reply.');
  if(replyUse!==undefined || x.kind==='skipped') {
    if(!w || !growthReplyDraft(w)) return invalid('Choose a contribution with a suggested reply.');
    if(x.date<localDay(w.draft!.at,p.zone)) return invalid('Choose the day you used or skipped this draft.');
  }
  const previous=w?rows.filter(r=>r.work===w.id && r!==existing):[];
  if(previous.some(r=>r.kind==='skipped') || (x.kind==='skipped' && !existing && (w?.closed || previous.length)))
    return invalid('Only an open, unsent reply can be skipped.');
  if(x.kind==='reply' && growthReplyDraft(w) && previous.some(r=>r.kind==='reply'))
    return invalid('The first relevant reply is already recorded. Correct it or add a case note.');
  const action=rows.find(r=>r.work===x.work && r.kind==='action');
  if(w && x.kind==='action') {
    if(action && action!==existing) return invalid('This action is already recorded.');
    if(d.form?.receipts.some(r=>r.work===w.id && localDay(r.at,p.zone)<x.date))
      return invalid('A linked form submission predates this action. Check the date or remove the attribution.');
    if(rows.some(r=>r.work===w.id && r.kind!=='action' && r.kind!=='pending' && r.date<x.date))
      return invalid('An outcome predates this action. Check the dates.');
  } else if(w && x.kind!=='pending' && x.kind!=='skipped' && (!action||action.date>x.date)) {
    return invalid('Record the original action and check its date first.');
  }
  const target=p.review?.success;
  const metric=x.kind!=='milestone'?undefined:existing?.metric??(target?.kind==='milestone'?target.label:undefined);
  if(x.kind==='milestone' && !metric) return invalid('Choose a custom result in Setup first.');
  const row:GrowthResult={...(metric&&{metric}),id:existing?.id??randomUUID(),kind:x.kind,date:x.date,recorded:now,
    ...(replyUse && {replyUse}),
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
  } else if(x.kind!=='unrelated') delete w.due;
  if(x.kind==='decline'||x.kind==='optout'||x.kind==='skipped') w.closed=now;
}

export function reports(d:GrowthDesk,p:GrowthProfile,now:number) {
  const today=localDay(now,p.zone);
  const results=d.results??[];
  const byWork=new Map(d.work.map(w=>[w.id,w]));
  const acted=new Map(results.filter(r=>r.kind==='action').map(r=>[r.work,r.date]));
  // A correction moves a record to the front. Use the earliest reported date, regardless of entry order.
  const firstReply=new Map<string,string>();
  for(const r of results) {
    if(r.kind!=='reply' || !r.work || r.date>today) continue;
    const sent=acted.get(r.work);
    const first=firstReply.get(r.work);
    if(sent && r.date>=sent && (!first || r.date<first)) firstReply.set(r.work,r.date);
  }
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
    // Event totals above follow the event date. Here each contribution belongs to its send date.
    const comparisons=new Map<string,NonNullable<GrowthReport['comparisons']>[number]>();
    for(const [id,date] of acted) {
      if(!id || date<since || date>today) continue;
      const route=byWork.get(id)?.route;
      if(!route) continue;
      const {channel,format}=route;
      const key=channel+':'+format;
      const group=comparisons.get(key)??{channel,format,complete:0,replied:0,later:0,unknown:0,pending:0};
      comparisons.set(key,group);
      // Dates are local calendar days. Even an immediate reply waits until the third date has ended.
      const end=shiftDay(date,2);
      if(end>=today) {
        group.pending++;
        continue;
      }
      group.complete++;
      const reply=firstReply.get(id);
      if(!reply) group.unknown++;
      else if(reply<=end) group.replied++;
      else group.later++;
    }
    return {days,since,rows:[...rows.values()],comparisons:[...comparisons.values()]};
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
