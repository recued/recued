import { randomUUID } from 'node:crypto';
import {
  growthCanDraft, growthDiscussion, growthContactBlocked, growthIdeaCovered, growthPublished, growthRejections, growthSite, growthSourceSelected, type GrowthCase, type GrowthDecision,
  type GrowthCriteria, type GrowthDaily, type GrowthDesk, type GrowthGroup, type GrowthOpportunity, type GrowthPile,
  type GrowthMatch, type GrowthProblem, type GrowthProfile, type GrowthRejection,
} from '@recued/contracts';
import { FTS_STOPWORDS } from '@recued/fts';
import { localDay, shiftDay } from './check-capability.js';
import { fields } from './resolve-request.js';
import { invalid, link, text } from './growth-sources.js';
import type { GrowthBook } from './growth-checks.js';
import { evaluateCriteria, readCriteria } from './growth-criteria.js';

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
const corpus = (c:Pick<GrowthOpportunity,'title'|'excerpt'>) => tokens(c.title+' '+c.excerpt);
const comparison = /\b(vs|versus|instead|replacing|replace|alternatives?|compare|comparison|switching|migrate)\b/;
const problem = /\b(how|why|where|help|need|solv\w*|recommend\w*|trouble|trying|avoid|prevent|stuck|looking|struggl\w*)\b/;
export function excluded(c:Pick<GrowthOpportunity,'title'|'excerpt'|'url'>,d:GrowthDesk) {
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
  return { match:match || c.source==='owner', topic, termsForGroup, audience, proof, fit, reasons, pitch, asks };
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

/** A previous account's participation is not evidence about the next account. */
function savedFacts(c:GrowthCase, old:GrowthProfile|undefined, p:GrowthProfile) {
  const discussion=c.issue?.discussion;
  if (!discussion || old?.criteria?.login?.toLowerCase()===p.criteria?.login?.toLowerCase()) return c;
  return {...c,issue:{...c.issue!,discussion:{...discussion,contacted:undefined}}};
}

export function previewCriteria(book:GrowthBook,p:GrowthProfile,now:number) {
  const desk=book.desk;
  if (!p.review || !desk) return;
  const kept=new Set(desk.work.flatMap(w=>w.cases));
  const result={accepted:0,excluded:0,keptExcluded:0};
  for (const c of [...book.cases,...desk.aside??[],...desk.archive??[]]) {
    if (c.source==='owner') continue;
    const item=savedFacts(c,book.profile,p);
    if (growthSourceSelected(item,p) && relevant(p,{...item},desk) && evaluateCriteria(item,p.criteria??{},now).accepted)
      result.accepted++;
    else {
      result.excluded++;
      if (kept.has(c.id)) result.keptExcluded++;
    }
  }
  return result.accepted+result.excluded ? result : undefined;
}

// Require the same signal on three different finds. A group kept with one click is one decision.
const repeats=3;
type Change = {rules:GrowthCriteria; message:string};
function changeFor(reason:GrowthRejection|'keep',finds:GrowthCase[],p:GrowthProfile,avoid:Set<string>,now:number):Change|undefined {
  const current=p.criteria??{};
  const label=reason==='keep'?'kept':'marked “'+growthRejections[reason]+'”';
  const issues=finds.flatMap(c=>c.source==='github' && c.issue?[c.issue]:[]);
  if(reason==='answered'||reason==='nothing') {
    const closed=issues.filter(i=>i.state==='closed').length;
    if(closed>=repeats && current.state==='any')
      return {rules:{state:'open'},message:`${closed} GitHub issues you ${label} were closed. Try setting Issue status to Open.`};
    const solved=issues.filter(i=>i.discussion?.solved===true).length;
    if(solved>=repeats && current.solved!=='require' && current.solved!=='exclude')
      return {rules:{solved:'exclude'},message:`${solved} GitHub issues you ${label} looked solved. Try setting Looks solved to Exclude. This checks public comments.`};
    // A busy thread is evidence of volume only. Pick the narrowest limit that skips three of these.
    const counts=issues.flatMap(i=>i.comments===undefined?[]:[i.comments]).sort((a,b)=>b-a);
    const threshold=counts[repeats-1];
    if((current.repliesMode??'require')==='require' && threshold && threshold>(current.minReplies??0) && threshold<=100001) {
      const n=counts.filter(count=>count>=threshold).length;
      return {rules:{maxReplies:threshold-1},message:`${n} GitHub issues you ${label} had at least ${threshold} ${threshold===1?'reply':'replies'}. Try setting Maximum replies to ${threshold-1}.`};
    }
  }
  const bots=issues.filter(i=>i.bot).length;
  if(reason!=='keep' && bots>=repeats && (current.human==='ignore'||current.human==='prefer'))
    return {rules:{human:'require'},message:`Bots opened ${bots} GitHub issues you ${label}. Try setting Written by a person to Require.`};

  const keywords=current.keywords??[];
  if(keywords.length>=12) return;
  // Use public titles only. Leave out links, addresses and words the campaign already asks for.
  const counts=new Map<string,number>();
  for(const c of finds) {
    const title=c.title.normalize('NFKC').split(/\s+/).filter(t=>!t.includes('@')&&!t.includes('://')).join(' ');
    for(const word of words(title)) if(!avoid.has(word) && /^\p{L}{3,32}$/u.test(word))
      counts.set(word,(counts.get(word)??0)+1);
  }
  const term=[...counts].filter(([,n])=>n>=repeats).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0];
  if(!term) return;
  const [text]=term;
  // Grouping tokenizes more loosely than discovery. Verify the title alone (e.g. “Visual++” vs “Visual”).
  const probe:GrowthCriteria={state:'any',human:'ignore',createdDays:0,keywords:[{text,mode:'require'}]};
  const count=finds.filter(c=>evaluateCriteria({...c,excerpt:''},probe,now).accepted).length;
  if(count<repeats) return;
  const mode=reason==='keep'?'prefer':'exclude';
  return {rules:{keywords:[...keywords,{text,mode}]},
    message:`${count} finds you ${label} had “${text}” in the title. Try setting that keyword to ${mode==='prefer'?'Prefer':'Exclude'}.`};
}

function discoverySuggestions(b:GrowthBook,p:GrowthProfile,now:number) {
  const d=b.desk!;
  const kept=new Set(d.work.flatMap(w=>w.cases.slice(0,1)));
  const decisions=new Map<GrowthRejection|'keep',GrowthCase[]>();
  for(const c of [...b.cases,...d.archive??[]]) {
    const reason=c.feedback?.kind==='wrong'?c.feedback.reason??'audience':kept.has(c.id)?'keep':undefined;
    if(!reason || c.source==='owner' || !growthSourceSelected(c,p) || !relevant(p,{...c},d) ||
      !evaluateCriteria(c,p.criteria??{},now).accepted) continue;
    const examples=decisions.get(reason)??[];
    examples.push(c);
    decisions.set(reason,examples);
  }
  const result:NonNullable<GrowthDaily['suggestions']>=[];
  const existing=(p.criteria?.keywords??[]).map(k=>k.text);
  const avoid=words([...p.topics,...p.competitors,p.audience,...existing].join(' ').normalize('NFKC'));
  const seen=new Set<string>();
  for(const [reason,finds] of [...decisions].sort((a,b)=>b[1].length-a[1].length)) {
    if(finds.length<repeats) break;
    const change=changeFor(reason,finds,p,avoid,now);
    if(!change) continue;
    const key=JSON.stringify(change.rules);
    if(seen.has(key)) continue;
    let criteria:GrowthCriteria;
    // A proposed combination must be one Setup will accept, even with other constraints in place.
    try { criteria=readCriteria({...p.criteria,...change.rules}); } catch { continue; }
    const preview=previewCriteria(b,{...p,criteria},now);
    if(!preview) continue;
    seen.add(key);
    if(change.rules.keywords) avoid.add(change.rules.keywords.at(-1)!.text);
    result.push({message:change.message,kept:preview.accepted,excluded:preview.excluded,keptExcluded:preview.keptExcluded});
    if(result.length===3) break;
  }
  return result;
}

const steps:Partial<Record<GrowthPile,string>>={
  write:'Find a public contact, then write to them', make:'Make a small test, demo or guide people can check',
  share:'Check the rules there, then share your link',
};
export function dailyReview(b:GrowthBook,p:GrowthProfile,now:number,reads:boolean) {
  const d=b.desk!;
  const {week,used}=capacity(d,p,now);
  const attention=b.cases.filter(c=>!c.dismissed && (c.updates.length || c.conversation?.state==='needs_reply' || (c.follow_up && c.follow_up<=now))).map(c=>c.id);
  const candidates=b.cases.filter(c=>!c.dismissed && !c.feedback && !c.follow_up && !c.updates.length &&
    !c.events.length && !d.work.some(w=>w.cases.includes(c.id)) && !excluded(c,d) && growthSourceSelected(c,p) &&
    (c.source==='owner'||reads)).flatMap(c=>{
      const s=signals(p,c);
      if (!s.match) return [];
      if (c.source==='owner' || !p.criteria) return [{c,s}];
      // Recheck saved evidence when the owner changes a rule. Keep all work and feedback intact.
      const match=evaluateCriteria(c,p.criteria,now);
      return match.accepted ? [{c:{...c,preference:match.bonus},s:{...s,reasons:[...s.reasons,...match.reasons]}}] : [];
    });
  // A preference orders the eligible finds. Use it again when the groups compete for a place.
  const preferred=(a:GrowthCase,z:GrowthCase)=>(z.preference??0)-(a.preference??0);
  const compare=(a:typeof candidates[number],z:typeof candidates[number])=>
    preferred(a.c,z.c) ||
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
    const discussion=growthDiscussion(c,p);
    const reply=(discussion||c.source==='forum'||c.source==='github') && p.channels.includes('reply');
    const at=discussion||c.source==='github'?'project':'forum';
    const placement=s.pitch && p.channels.includes('pitch') && growthCanDraft(c,'pitch',p);
    const step=discussion?'Read the latest replies on GitHub. If you can help, answer the question in your own words.':steps[c.sorted?.pile??'none']??(reply?growthCanDraft(c,'reply',p)?'Review '+at+' rules before replying':
      'Check the '+at+' rules, then write your own reply. AI drafts are off for this '+at:
      c.sorted?.pile==='answer'?'Check the rules there, then write your own answer':placement?'Check guest guidelines':
      s.proof===undefined?'Add proof or find a venue':'Check guidelines or choose a venue for an independent example');
    const active=d.work.some(w=>!w.closed && w.route && growthSite(w.route.url)===growthSite(c.url));
    const group:GrowthGroup={cases:items.map(x=>x.c.id),origins,reasons:s.reasons,
      ...(s.proof!==undefined && {proof:s.proof}),step:active?'Check the open contribution at this destination first':step,shortlist:false};
    // The queue keeps no find the AI set aside, except one the owner brought back.
    return {first,group,actionable:!active&&(!!c.sorted||reply||placement||c.source==='owner'||(origins>1 && s.proof!==undefined))};
  }).sort((a,z)=>preferred(a.first.c,z.first.c) || Number(!!z.first.c.sorted)-Number(!!a.first.c.sorted) || Number(z.first.s.fit)-Number(a.first.s.fit) ||
    z.first.s.audience.length-a.first.s.audience.length || z.group.origins-a.group.origins || compare(a.first,z.first));
  const shown=new Set<string>();
  for (const {first,group,actionable} of ranked) {
    const site=growthSite(first.c.url);
    if(actionable && shown.size<3 && used<p.review!.capacity && !shown.has(site)) {
      shown.add(site);
      group.shortlist=true;
    }
  }
  return {...d,week,used,groups:ranked.map(r=>r.group),attention,
    // The campaign picker and Keep only need the groups. Replay saved finds for the full review.
    get suggestions() { return discoverySuggestions(b,p,now); }};
}

const failures=/\b(?:breaks|broken|cannot|can t|errors?|fail(?:s|ed|ing|ures?)?|unable|crash(?:es|ed|ing)?)\b/;
function copies(c:GrowthCase) {
  const title=tokens(c.title).replace(/^(?:(?:ask hn|show hn|repost|cross post|crosspost|x post|xpost|re) )+/,'');
  const keys=['title '+title], excerpt=tokens(c.excerpt);
  if(excerpt.length>=40) keys.push('text '+excerpt);
  return keys;
}

/** A tutorial can address several questions even when each needs its own reply.
 * Start with the eligible daily groups. Never merge the actual reply choices. */
export function repeatedProblems(d:GrowthDesk & {groups:GrowthGroup[]},p:GrowthProfile,cases:GrowthCase[],matches:GrowthMatch[]) {
  const open=new Set(d.groups.flatMap(g=>g.cases));
  const avoid=words([...p.topics,...p.competitors,p.audience].join(' '));
  const published=new Set(d.work.filter(w=>growthPublished(d,w)).flatMap(w=>w.cases));
  const covered=new Set<string>(), rejected=new Set<string>();
  const groups=new Map<string,{topic:string;term:string;items:GrowthCase[]}>();
  for(const c of [...cases,...d.archive??[]]) {
    if(c.source==='owner') continue;
    if(c.feedback?.reason==='commercial') copies(c).forEach(key=>rejected.add(key));
    const done=c.feedback?.kind==='covered'||published.has(c.id);
    if(!done && (!open.has(c.id)||c.separate||c.feedback||c.dismissed||c.source==='podcasts')) continue;
    const {topic,termsForGroup,asks}=signals(p,c);
    if(!topic || (!done && !asks && !failures.test(corpus(c)))) continue;
    for(const term of termsForGroup) {
      if(avoid.has(term) || !/\p{L}/u.test(term)) continue;
      const key=topic+'\0'+term;
      if(done) { covered.add(key); continue; }
      const group=groups.get(key)??{topic,term,items:[] as GrowthCase[]};
      group.items.push(c);
      groups.set(key,group);
    }
  }

  // Several shared words can describe the same set of questions. Check
  // coverage against all of them before choosing a suggestion.
  const candidates=new Map<string,GrowthProblem>();
  for(const {topic,term,items} of groups.values()) {
    if(items.length<2) continue;
    const seen=new Set<string>();
    const support=items.filter(c=>{
      // One feed can link to several sites and one site can have several feeds.
      const keys=[growthSite(c.url),...copies(c)];
      if(c.samePublisher) keys.push(c.samePublisher);
      if(c.feed) keys.push(growthSite(c.feed));
      if(keys.some(k=>seen.has(k)||rejected.has(k))) return false;
      keys.forEach(k=>seen.add(k));
      return true;
    });
    if(support.length<2) continue;
    const ids=support.map(c=>c.id), key=ids.join();
    const same=candidates.get(key);
    if(same) same.terms.push(term);
    else candidates.set(key,{topic,terms:[term],cases:ids});
  }
  const used=new Set<string>();
  const result:GrowthProblem[]=[];
  for(const g of [...candidates.values()].sort((a,b)=>b.cases.length-a.cases.length || b.terms.length-a.terms.length)) {
    if(g.cases.some(id=>used.has(id)) || g.terms.some(term=>covered.has(g.topic+'\0'+term))) continue;
    const related=matches.filter(m=>g.terms.some(t=>m.terms.includes(t)) && g.cases.filter(id=>m.cases.includes(id)).length>=2)
      .map(m=>d.ideas!.find(i=>i.id===m.idea)!);
    if(related.some(i=>growthIdeaCovered(d,i))) continue;
    const idea=related.find(i=>!i.stale&&!d.work.some(w=>w.idea===i.id));
    result.push({...g,terms:g.terms.slice(0,4),...(idea&&{idea:idea.id})});
    g.cases.forEach(id=>used.add(id));
    if(result.length===3) break;
  }
  return result;
}

export function choose(b:GrowthBook,p:GrowthProfile,now:number,reads:boolean,x:GrowthDecision) {
  const d=b.desk!;
  // Activity events change which items are eligible. Review history must not affect that choice.
  const log=(c:GrowthCase,label:string)=>{ c.choices=[{at:now,label},...c.choices??[]].slice(0,20); };
  const logGroup=(ids:string[],label:string)=>{
    for(const c of b.cases) if(ids.includes(c.id)) log(c,label);
  };
  if(!x || typeof x.kind!=='string') return invalid('Choose a review action.');
  if(x.kind==='release') {
    fields(x,['kind','work']);
    const index=d.work.findIndex(w=>w.id===x.work);
    if(index<0) return invalid('Choose a kept item.');
    if(d.results?.some(e=>e.work===x.work)) return invalid('Keep the contribution with its recorded results.');
    if(d.work[index]!.closed) return invalid('Closed contributions stay in history.');
    logGroup(d.work[index]!.cases,'Released');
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
    log(back,'Brought back');
    return;
  }
  fields(x,x.kind==='keep'?['kind','id','idea']:x.kind==='covered'?['kind','id','article']:
    x.kind==='reject'?['kind','id','reason']:x.kind==='publisher'?['kind','id','original']:['kind','id']);
  const c=b.cases.find(c=>c.id===x.id);
  if(!c||c.dismissed) return invalid('Choose an open case.');
  if(x.kind==='archive') {
    if((c.conversation && c.conversation.state!=='resolved')||c.watching||c.follow_up||c.updates.length||d.work.some(w=>!w.closed&&w.cases.includes(c.id)))
      return invalid('Close linked work, stop watching and clear reminders before archiving.');
    log(c,'Archived');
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
    if(c.feedback) log(c,'Undid feedback');
    // Undoing a reason must leave an earlier decision to split a group or link publishers intact.
    // The old one-click action also undid grouping.
    if(c.feedback?.reason) {
      delete c.feedback;
      return;
    }
    delete c.feedback;
    delete c.separate;
    delete c.samePublisher;
  } else if(x.kind==='split') c.separate=true;
  else if(x.kind==='wrong'||x.kind==='covered'||x.kind==='reject') {
    if(d.work.some(w=>w.cases.includes(c.id))) return invalid('Release this choice first.');
    if(x.kind==='reject') {
      if(typeof x.reason!=='string'||!Object.hasOwn(growthRejections,x.reason)) return invalid('Choose a reason for passing on this find.');
      c.feedback={kind:'wrong',reason:x.reason};
    } else c.feedback={kind:x.kind,...(x.kind==='covered' && x.article!==undefined && {article:link(x.article)})};
    log(c,c.feedback.kind==='covered'?'Already covered':growthRejections[c.feedback.reason??'audience']);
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
        logGroup(cases,'Kept');
        kept.cases=cases;
        return;
      }
    }
    if(daily.used>=p.review!.capacity) return invalid('This week is full. Release another choice first.');
    logGroup(cases,'Kept');
    d.work.unshift({id:randomUUID(),kept:now,cases,...(x.idea&&{idea:x.idea})});
  } else invalid('Choose a review action.');
}
