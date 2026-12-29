import { randomUUID } from 'node:crypto';
import {
  growthCanDraft, growthContactBlocked, growthSite, growthSourceSelected, type GrowthCase, type GrowthDestination, type GrowthProfile,
  type GrowthWork, type GrowthWorkChange,
} from '@recued/contracts';
import type { GrowthBook } from './growth-checks.js';
import { capacity } from './growth-daily.js';
import { integer, invalid, link, text } from './growth-sources.js';
import { fields } from './resolve-request.js';

function destination(raw:GrowthDestination,p:GrowthProfile):GrowthDestination {
  fields(raw,['name','url','audience','channel','rules','policy','format','step','asset','proof']);
  if(!p.channels.includes(raw.channel) || !['human','assisted'].includes(raw.policy) ||
    !['text','demo','checklist'].includes(raw.format)) return invalid('Choose a channel, format and editorial policy.');
  fields(raw.proof,['fact','url']);
  return {
    name:text(raw.name,120,'a destination'),url:link(raw.url),audience:text(raw.audience,300,'an audience'),
    channel:raw.channel,policy:raw.policy,format:raw.format,rules:text(raw.rules,500,'guidelines or an invitation'),
    step:text(raw.step,200,'a public next step'),...(raw.asset!==undefined&&{asset:link(raw.asset)}),
    proof:{url:link(raw.proof.url),fact:text(raw.proof.fact,600,'a verified fact')},
  };
}
const ideaFor=(b:GrowthBook,w:GrowthWork)=>b.desk!.ideas?.find(i=>i.id===w.idea);
export function workHold(b:GrowthBook,p:GrowthProfile,w:GrowthWork,reads:boolean):string|undefined {
  if(w.closed) return 'Closed. Saved for your records.';
  const results=b.desk!.results?.filter(e=>e.work===w.id);
  if(results?.some(e=>e.kind==='action')) return 'Marked as used. The reviewed version is saved.';
  if(results?.some(e=>e.kind==='pending')) return 'Delivery uncertain. Check the original service before retrying.';
  const r=w.route;
  if(!r) return 'Check guidelines and choose a destination.';
  if(growthContactBlocked(b.desk!,growthSite(r.url))) return 'Contact blocked for this destination.';
  if(r.policy==='human') return 'Human writing only. Use the guidelines and write your own contribution.';
  if(w.invalidated) return 'Review changed rules or evidence and confirm the destination again.';
  if(!p.channels.includes(r.channel)) return 'Enable this channel in Setup.';
  const target=growthSite(r.url);
  const same=(host:string)=>target===host || target.endsWith('.'+host);
  if(same('news.ycombinator.com') || (same('dev.to')&&r.channel==='reply') ||
    (same('podcasts.apple.com') && r.channel!=='pitch') ||
    (p.forum?.host===target && r.channel==='reply'&&!p.forum.replies))
    return 'Research only for this destination and format.';
  for(const id of w.cases) {
    const c=b.cases.find(c=>c.id===id);
    if(!c || c.dismissed || !growthSourceSelected(c,p) || (c.source!=='owner'&&!reads)) return 'Check the source and read permission.';
    if(growthContactBlocked(b.desk!,growthSite(c.url))) return 'Contact blocked for a source.';
    if(r.channel==='reply' && id===w.cases[0] && (growthSite(c.url)!==target || !growthCanDraft(c,'reply',p)))
      return 'Only reply in a discussion that allows assisted writing.';
  }
  if(r.channel==='reply'&&!w.cases.length) return 'Choose a discussion before preparing a reply.';
  const idea=ideaFor(b,w);
  if(w.idea && (!idea?.public || idea.stale)) return 'Verify the public claim in Ideas.';
  const proofs=idea?.public?[idea.public.fact]:p.evidence;
  if(!proofs.some(f=>f.url===r.proof.url && f.fact===r.proof.fact)) return 'Proof changed. Review and choose a current fact.';
}

export function changeWork(b:GrowthBook,p:GrowthProfile,w:GrowthWork,x:GrowthWorkChange,now:number,reads:boolean) {
  const d=b.desk!;
  if(!x || typeof x.kind!=='string') return invalid('Choose a contribution action.');
  if(x.kind==='destination') {
    fields(x,['kind','route','additional']);
    if(typeof x.additional!=='boolean' || w.closed) return invalid('Choose an open contribution.');
    if(!x.additional && d.results?.some(e=>e.work===w.id)) return invalid('Keep the destination with its results.');
    const route=destination(x.route,p);
    if(growthContactBlocked(d,growthSite(route.url))) return invalid('Contact blocked for this destination.');
    if(x.additional && (!w.route || capacity(d,p,now).used>=p.review!.capacity))
      return invalid('Choose the first destination and check weekly capacity.');
    if(d.work.some(other=>(x.additional||other!==w) && !other.closed && other.route?.channel===route.channel &&
      growthSite(other.route.url)===growthSite(route.url) && (other.idea && other.idea===w.idea || w.cases.some(id=>other.cases.includes(id)))))
      return invalid('Review the open attempt at this destination first.');
    const target:GrowthWork=x.additional?{id:randomUUID(),cases:w.cases.slice(),kept:now,...(w.idea&&{idea:w.idea})}:w;
    target.route=route;
    target.checked=now;
    delete target.invalidated;
    delete target.draft;
    delete target.completedSteps;
    for(const other of d.work) if(other.route && other!==target && other.route.channel===route.channel &&
      growthSite(other.route.url)===growthSite(route.url) && (other.route.rules!==route.rules||other.route.policy!==route.policy))
      other.invalidated=true;
    if(x.additional) d.work.unshift(target);
    return;
  }
  if(x.kind==='remind') {
    fields(x,['kind','days']);
    if(w.closed) return invalid('This contribution is closed.');
    w.due=now+integer(x.days,1,90,'reminder days')*86400000;
    return;
  }
  if(x.kind==='step') {
    fields(x,['kind','index','done']);
    const hold=workHold(b,p,w,reads);
    if(hold) return invalid(hold);
    if(!w.draft || typeof x.done!=='boolean' || !p.review?.steps) return invalid('Choose a draft review step.');
    const index=integer(x.index,0,p.review.steps.length-1,'a review step');
    const done=new Set(w.completedSteps);
    if(x.done) done.add(index);
    else done.delete(index);
    w.completedSteps=[...done];
    return;
  }
  if(x.kind==='edit') fields(x,['kind','title','text']);
  else fields(x,['kind']);
  if(x.kind==='reviewed'||x.kind==='block'||x.kind==='close') {
    if(x.kind==='block') {
      if(!w.route) return invalid('Choose a destination first.');
      const site=growthSite(w.route.url);
      if(!d.blocked.includes(site)) d.blocked.push(site);
    }
    if(x.kind!=='reviewed') w.closed=now;
    delete w.due;
    return;
  }
  const hold=workHold(b,p,w,reads);
  if(hold) return invalid(hold);
  if(x.kind==='prepare') {
    if(w.draft && (w.draft.author!=='template' || p.model==='off')) return invalid('Review your saved draft.');
    return;
  }
  if(!w.draft) return invalid('Prepare a draft first.');
  if(x.kind==='edit') {
    w.draft.title=text(x.title,240,'a title');
    w.draft.text=text(x.text,10000,'draft text');
    w.draft.author='owner';
    w.draft.at=now;
    delete w.completedSteps;
  } else if(x.kind==='check') {
    if(p.review?.steps?.some((_,i)=>!w.completedSteps?.includes(i))) invalid('Complete the review steps for this draft first.');
  } else invalid('Choose a contribution action.');
}

/** Explicit allowlist. Invitation notes, idea labels, files and contact data stay private. */
export function workInput(b:GrowthBook,p:GrowthProfile,w:GrowthWork) {
  const route=w.route!;
  const c=b.cases.find(c=>c.id===w.cases[0]);
  const title=ideaFor(b,w)?.public?.title??c!.title;
  const item:GrowthCase={id:w.id,title,url:c?.url??route.proof.url,excerpt:c?.excerpt??'',source:c?.source??'owner',
    ...(c?.issue && {issue:c.issue}),
    opened:w.kept,drafts:w.draft?[w.draft]:[],score:0,reasons:[],watching:false,updates:[],events:[]};
  const profile:GrowthProfile={...p,audience:route.audience,evidence:[route.proof],topics:[title]};
  return {item,profile,route};
}
export function nextArticle(b:GrowthBook,p:GrowthProfile,reads:boolean) {
  return b.desk!.work.filter(w=>!w.draft && !w.due && w.route?.channel==='article' && !workHold(b,p,w,reads))
    .sort((a,z)=>z.cases.length-a.cases.length || a.kept-z.kept)[0];
}
