import { randomUUID } from 'node:crypto';
import {
  growthContactBlocked, growthFollowLimit, growthSite, growthSourceSelected,
  type GrowthFollowChange, type GrowthFollowView, type GrowthProfile, type GrowthResult, type GrowthWork,
} from '@recued/contracts';
import { localDay, shiftDay } from './check-capability.js';
import type { GrowthBook } from './growth-checks.js';
import { invalid, text } from './growth-sources.js';
import { fields } from './resolve-request.js';

// Recheck the posted action, original reply and contact blocks on every view.
function eligible(b:GrowthBook,p:GrowthProfile,reads:boolean,w:GrowthWork,results:GrowthResult[],linked?:string) {
  const blocked=(url:string)=>growthContactBlocked(b.desk!,growthSite(url));
  if(w.closed!==undefined || !w.route || blocked(w.route.url) || !p.channels.includes(w.route.channel)) return;
  if(results.some(r=>r.kind==='optout'||r.kind==='decline'||r.kind==='skipped')) return;
  const action=results.find(r=>r.kind==='action');
  if(!action) return;
  for(const id of w.cases) {
    const c=b.cases.find(item=>item.id===id);
    if(!c || c.dismissed!==undefined || blocked(c.url) || !growthSourceSelected(c,p) || (c.source!=='owner'&&!reads)) return;
  }
  // Older or handwritten posts can have several replies on the same day.
  // A second report or a correction can change their order.
  const replies=results.filter(r=>r.kind==='reply' && r.date>=action.date);
  return replies.find(r=>r.id===linked)??replies.sort((a,z)=>a.date.localeCompare(z.date)||a.recorded-z.recorded)[0];
}

/** Notes never become results. A corrected reply or a contact block can turn
 * off its reminder without touching an independent case or work reminder. */
export function present(b:GrowthBook,p:GrowthProfile,now:number,reads:boolean):GrowthFollowView {
  const d=b.desk!;
  if(!d.follow?.length && !d.results?.some(r=>r.kind==='reply' && r.work)) return {items:[],due:0};
  const today=localDay(now,p.zone);
  const byWork=new Map<string,GrowthResult[]>();
  for(const r of d.results??[]) if(r.work) {
    const results=byWork.get(r.work)??[];
    results.push(r);
    byWork.set(r.work,results);
  }
  const items:GrowthFollowView['items']=[];
  for(const w of d.work) {
    const notes=d.follow?.filter(n=>n.work===w.id)??[];
    const results=byWork.get(w.id);
    const reply=results && eligible(b,p,reads,w,results,notes[0]?.reply);
    if(!reply && !notes.length) continue;
    const open=reply && notes.find(n=>n.reply===reply.id && n.done===undefined);
    items.push({work:w.id,...(reply && {reply:reply.id}),...(open && {open:open.id,due:open.date<=today})});
  }
  items.sort((a,z)=>Number(!!z.due)-Number(!!a.due)||Number(!!z.open)-Number(!!a.open)||Number(!!z.reply)-Number(!!a.reply));
  return {items,due:items.filter(item=>item.due).length};
}

export function change(b:GrowthBook,p:GrowthProfile,now:number,reads:boolean,x:GrowthFollowChange) {
  fields(x,x?.kind==='save'?['kind','work','question','next','date','corrects']:['kind','work','id']);
  const d=b.desk!, notes=d.follow??[];
  const id=x.kind==='save'?x.corrects:x.id;
  const prior=notes.find(n=>n.id===id && n.work===x.work);
  if((x.kind!=='save'||id!==undefined) && !prior) return invalid('Choose a saved follow-up on this contribution.');
  if(x.kind==='remove') {
    d.follow=notes.filter(n=>n!==prior);
    return;
  }
  const item=present(b,p,now,reads).items.find(i=>i.work===x.work);
  if(!item?.reply || (prior && prior.reply!==item.reply))
    return invalid('Choose an open contribution with a posted action and a relevant reply.');
  if(x.kind==='done') {
    if(item.open!==x.id) return invalid('This follow-up is no longer open.');
    prior!.done=now;
    return;
  }
  if(x.kind!=='save') return invalid('Choose a follow-up action.');
  if(!prior && item.open) return invalid('Complete or correct the open follow-up first.');
  if(!prior && notes.length>=growthFollowLimit) return invalid('Remove an old follow-up to make room.');
  const question=text(x.question,350,'the question they asked');
  const next=text(x.next,350,'your next step');
  const date=x.date, today=localDay(now,p.zone);
  if(typeof date!=='string' || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      shiftDay(date,0)!==date || (date!==prior?.date && (date<today || date>shiftDay(today,90))))
    return invalid('Choose today or a day in the next 90 days.');
  if(prior) {
    if(prior.done!==undefined && date!==prior.date) return invalid('A completed follow-up has no new reminder.');
    Object.assign(prior,{question,next,date});
  } else {
    d.follow=[{id:randomUUID(),work:item.work,reply:item.reply,recorded:now,question,next,date},...notes];
  }
}
