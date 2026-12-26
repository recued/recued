import { randomUUID } from 'node:crypto';
import {
  growthCanDraft, growthContactBlocked, growthSite, growthSourceSelected, type GrowthCase, type GrowthDecision,
  type GrowthDesk, type GrowthGroup, type GrowthOpportunity, type GrowthPile, type GrowthProfile,
} from '@recued/contracts';
import { FTS_STOPWORDS } from '@recued/fts';
import { localDay, shiftDay } from './check-capability.js';
import { fields } from './resolve-request.js';
import { invalid, link, text } from './growth-sources.js';
import type { GrowthBook } from './growth-checks.js';

// Function words, plus words too common in titles to identify an audience or join two
// questions. "Ask", "show" and "tell" are also Hacker News headings.
const stop = new Set([...FTS_STOPWORDS, ...(
  'after ago all already also always among anyone anything around ask back because before best better both ' +
  'different doing don down else etc even every everyone everything few find first get getting going good got help here ' +
  'just keep know last let like look looking lot made make making many more most much need new nothing not now off ' +
  'one only other out over own people really same say see seems self show since small some something still sure take ' +
  'tell thing things think through time today too tools trying use used using very want way well why without work ' +
  'working year years yet').split(' ')]);
export const words = (s:string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(w=>!stop.has(w)));
const tokens = (s:string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
const contains = (s:string, term:string) => !!tokens(term) && (' '+s+' ').includes(' '+tokens(term)+' ');
const overlap = (a:Set<string>, b:Set<string>) => [...a].filter(w=>b.has(w));
const corpus = (c:GrowthOpportunity) => tokens(c.title+' '+c.excerpt);
const comparison = /\b(vs|versus|instead|replacing|replace|alternatives?|compare|comparison|switching|migrate)\b/;
const problem = /\b(how|why|where|help|need|solv\w*|recommend\w*|trouble|trying|avoid|prevent|stuck|looking|struggl\w*)\b/;
export function excluded(c:GrowthOpportunity,d:GrowthDesk) {
  return growthContactBlocked(d,growthSite(c.url)) || d.muted.some(t=>contains(corpus(c),t));
}

function signals(p:GrowthProfile,c:GrowthOpportunity) {
  const content=corpus(c);
  const terms=words(content);
  const topic=p.topics.find(t=>contains(content,t));
  const rival=p.competitors.find(t=>contains(content,t));
  const audience=overlap(terms,words(p.audience));
  const asks=c.title.includes('?') || problem.test(content);
  const match=!!topic || !!(rival && comparison.test(content)) || (audience.length>0 && asks);
  const proofs=p.evidence.map((f,i)=>({i,hits:overlap(terms,words(f.fact)).length})).sort((a,b)=>b.hits-a.hits);
  const proof=proofs[0]?.hits ? proofs[0].i : undefined;
  const ask=asks || comparison.test(content);
  const pitch=c.source==='podcasts' || /\b(guest|interview|newsletter|pitch|submissions|contribute)\b/.test(content);
  const goal=p.review!.goal;
  // Only rank already relevant opportunities. Never put the owner's goal in a search term.
  const goalTerms=goal==='custom'?overlap(terms,words(p.review!.objective!)):[];
  const fit=goal==='custom' ? goalTerms.length>0 : goal==='placements' ? pitch : goal==='conversations' ? ask : ask && proof!==undefined;
  const reasons=[
    ...(topic ? ['Topic · '+topic] : []), ...(rival && comparison.test(content) ? ['Comparison · '+rival] : []),
    ...(audience.length ? ['Audience · '+audience.join(', ')] : []),
    ...(c.source==='owner' ? ['Selected by you'] : []),
    ...(fit ? [goal==='custom' ? 'Goal · '+goalTerms.join(', ') : goal==='placements' ? 'Possible guest venue' : goal==='conversations' ? 'Question to research' : 'Example for an inquiry'] : []),
  ];
  const termsForGroup=words(c.title);
  for (const t of words([topic ?? '',p.audience].join(' '))) termsForGroup.delete(t);
  return { match:match || c.source==='owner', topic, termsForGroup, audience, proof, fit, reasons, pitch };
}

export function relevant(p:GrowthProfile,c:GrowthOpportunity,d:GrowthDesk) {
  if (excluded(c,d)) return false;
  const s=signals(p,c);
  if(!s.match) return false;
  c.reasons=s.reasons;
  c.score=25 + (s.fit?30:0) + (s.audience.length?25:0) + (s.proof!==undefined?20:0);
  return true;
}

export function capacity(d:GrowthDesk,p:GrowthProfile,now:number) {
  const today=localDay(now,p.zone);
  const week=shiftDay(today,-((new Date(today).getUTCDay()+6)%7));
  const used=d.work.filter(w=>w.kept<=now && localDay(w.kept,p.zone)>=week).length;
  return {week,used};
}

const steps:Partial<Record<GrowthPile,string>>={
  write:'Find a public contact, then write to them', make:'Make a small test, demo or guide people can check',
  share:'Check the rules there, then share your link',
};
export function dailyReview(b:GrowthBook,p:GrowthProfile,now:number,reads:boolean) {
  const d=b.desk!;
  const {week,used}=capacity(d,p,now);
  const attention=b.cases.filter(c=>!c.dismissed && (c.updates.length || (c.follow_up && c.follow_up<=now))).map(c=>c.id);
  const candidates=b.cases.filter(c=>!c.dismissed && !c.feedback && !c.follow_up && !c.updates.length &&
    !c.events.length && !d.work.some(w=>w.cases.includes(c.id)) && !excluded(c,d) && growthSourceSelected(c,p) &&
    (c.source==='owner'||reads)).map(c=>({c,s:signals(p,c)})).filter(x=>x.s.match);
  const compare=(a:typeof candidates[number],z:typeof candidates[number])=>
    Number(!!z.c.sorted)-Number(!!a.c.sorted) || Number(z.s.fit)-Number(a.s.fit) || z.s.audience.length-a.s.audience.length ||
    Number(z.s.proof!==undefined)-Number(a.s.proof!==undefined) ||
    (z.c.published??0)-(a.c.published??0) || a.c.url.localeCompare(z.c.url);
  const clusters:(typeof candidates)[]=[];
  for(const item of candidates.sort(compare)) {
    // Two people who ask alike still need two answers.
    const alone=(c:GrowthCase)=>c.separate || c.sorted?.pile==='answer';
    const group=clusters.find(([first])=>first && !alone(first.c) && !alone(item.c) &&
      (tokens(first.c.title)===tokens(item.c.title) || (first.s.topic && first.s.topic===item.s.topic &&
        overlap(first.s.termsForGroup,item.s.termsForGroup).length>=1)));
    if(group) group.push(item);
    else clusters.push([item]);
  }
  const ranked=clusters.map(items=>{
    const first=items[0]!;
    const {s,c}=first;
    const origins=new Set(items.map(x=>x.c.samePublisher??growthSite(x.c.url))).size;
    const reply=(c.source==='forum'||c.source==='github') && p.channels.includes('reply');
    const at=c.source==='github'?'project':'forum';
    const placement=s.pitch && p.channels.includes('pitch') && growthCanDraft(c,'pitch',p);
    const step=steps[c.sorted?.pile??'none']??(reply?growthCanDraft(c,'reply',p)?'Review '+at+' rules before replying':
      'Check the '+at+' rules, then write your own reply. AI drafts are off for this '+at:
      c.sorted?.pile==='answer'?'Check the rules there, then write your own answer':placement?'Check guest guidelines':
      s.proof===undefined?'Add proof or find a venue':'Check guidelines or choose a venue for an independent example');
    const active=d.work.some(w=>!w.closed && w.route && growthSite(w.route.url)===growthSite(c.url));
    const group:GrowthGroup={cases:items.map(x=>x.c.id),origins,reasons:s.reasons,
      ...(s.proof!==undefined && {proof:s.proof}),step:active?'Check the open contribution at this destination first':step,shortlist:false};
    // The queue keeps no find the AI set aside, except one the owner brought back.
    return {first,group,actionable:!active&&(!!c.sorted||reply||placement||c.source==='owner'||(origins>1 && s.proof!==undefined))};
  }).sort((a,z)=>Number(!!z.first.c.sorted)-Number(!!a.first.c.sorted) || Number(z.first.s.fit)-Number(a.first.s.fit) ||
    z.first.s.audience.length-a.first.s.audience.length || z.group.origins-a.group.origins || compare(a.first,z.first));
  const shown=new Set<string>();
  for (const {first,group,actionable} of ranked) {
    const site=growthSite(first.c.url);
    if(actionable && shown.size<3 && used<p.review!.capacity && !shown.has(site)) {
      shown.add(site);
      group.shortlist=true;
    }
  }
  return {...d,week,used,groups:ranked.map(r=>r.group),attention};
}

export function choose(b:GrowthBook,p:GrowthProfile,now:number,reads:boolean,x:GrowthDecision) {
  const d=b.desk!;
  if(!x || typeof x.kind!=='string') return invalid('Choose a review action.');
  if(x.kind==='release') {
    fields(x,['kind','work']);
    const index=d.work.findIndex(w=>w.id===x.work);
    if(index<0) return invalid('Choose a kept item.');
    if(d.results?.some(e=>e.work===x.work)) return invalid('Keep the contribution with its recorded results.');
    if(d.work[index]!.closed) return invalid('Closed contributions stay in history.');
    d.work.splice(index,1);
    return;
  }
  if(x.kind==='unblock'||x.kind==='mute'||x.kind==='unmute') {
    fields(x,['kind','value']);
    const value=text(x.value,253,'a filter');
    if(x.kind==='unblock') d.blocked=d.blocked.filter(s=>s!==value);
    else if(x.kind==='unmute') d.muted=d.muted.filter(s=>s!==value);
    else if(!d.muted.includes(value)) {
      if(!tokens(value)||d.muted.length>=40) return invalid('Use up to 40 words or phrases.');
      d.muted.push(value);
    }
    return;
  }
  if(!('id' in x)) return invalid('Choose a case.');
  if(x.kind==='bring_back') {
    fields(x,['kind','id']);
    const back=d.aside?.find(c=>c.id===x.id);
    if(!back) return invalid('Choose a find that was set aside.');
    if(b.cases.length>=60) return invalid('Your queue is full. Archive a finished case to make room.');
    d.aside=d.aside!.filter(c=>c!==back);
    b.cases.unshift(back);
    return;
  }
  fields(x,x.kind==='keep'?['kind','id','idea']:x.kind==='covered'?['kind','id','article']:x.kind==='publisher'?['kind','id','original']:['kind','id']);
  const c=b.cases.find(c=>c.id===x.id);
  if(!c||c.dismissed) return invalid('Choose an open case.');
  if(x.kind==='archive') {
    if(c.watching||c.follow_up||c.updates.length||d.work.some(w=>!w.closed&&w.cases.includes(c.id)))
      return invalid('Close linked work, stop watching and clear reminders before archiving.');
    (d.archive??=[]).unshift(c);
    b.cases=b.cases.filter(other=>other!==c);
    delete b.baseline[c.id];
  } else if(x.kind==='publisher') {
    const original=b.cases.find(other=>other.id===x.original);
    if(!original || original===c || !dailyReview(b,p,now,reads).groups.some(g=>g.cases.includes(c.id)&&g.cases.includes(original.id)))
      return invalid('Choose two sources of the same question.');
    c.samePublisher=original.samePublisher??growthSite(original.url);
  } else if(x.kind==='block') {
    const domain=growthSite(c.url);
    if(!d.blocked.includes(domain)) d.blocked.push(domain);
  } else if(x.kind==='undo') {
    delete c.feedback;
    delete c.separate;
    delete c.samePublisher;
  } else if(x.kind==='split') c.separate=true;
  else if(x.kind==='wrong'||x.kind==='covered') {
    if(d.work.some(w=>w.cases.includes(c.id))) return invalid('Release this choice first.');
    c.feedback={kind:x.kind,...(x.kind==='covered' && x.article!==undefined && {article:link(x.article)})};
  } else if(x.kind==='keep') {
    const daily=dailyReview(b,p,now,reads);
    const group=daily.groups.find(g=>g.cases.includes(c.id));
    if(c.feedback || excluded(c,d) || !growthSourceSelected(c,p) || (c.source!=='owner'&&!reads) ||
      d.work.some(w=>w.cases.includes(c.id))) return invalid('Check the source, access and filters first.');
    const cases=[c.id,...(group?.cases??[]).filter(id=>id!==c.id)];
    if(x.idea!==undefined) {
      const idea=d.ideas?.find(i=>i.id===x.idea);
      if(!idea || idea.stale || !group) return invalid('Review the question and current idea first.');
      const kept=d.work.find(w=>w.idea===idea.id);
      if(kept) {
        if(kept.cases.length || kept.route || kept.closed) return invalid('Open the existing contribution for this idea.');
        // The owner is adding evidence to a choice that already occupies a place.
        kept.cases=cases;
        return;
      }
    }
    if(daily.used>=p.review!.capacity) return invalid('This week is full. Release another choice first.');
    d.work.unshift({id:randomUUID(),kept:now,cases,...(x.idea&&{idea:x.idea})});
  } else invalid('Choose a review action.');
}
