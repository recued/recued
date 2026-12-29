import { randomUUID } from 'node:crypto';
import { growthSourceSelected, type GrowthCase, type GrowthDesk, type GrowthEntry, type GrowthGroup, type GrowthIdeaChange, type GrowthLibrary, type GrowthProfile } from '@recued/contracts';
import { fields } from './resolve-request.js';
import { integer, invalid, link, text } from './growth-sources.js';
import { capacity, excluded, repeatedProblems, words } from './growth-daily.js';

const identity=(e:GrowthEntry)=>JSON.stringify([e.section,e.name]);
function readLibrary(input:GrowthLibrary):GrowthLibrary {
  fields(input,['name','revision','notes','entries']);
  if(!Array.isArray(input.entries)||!input.entries.length||input.entries.length>500)
    return invalid('Select between 1 and 500 entries.');
  const entries=input.entries.map(raw=>{
    fields(raw,['section','name','detail']);
    return {section:text(raw.section,260,'a section'),name:text(raw.name,180,'an entry name'),
      detail:raw.detail===''?'':text(raw.detail,900,'a description')};
  });
  if(new Set(entries.map(identity)).size!==entries.length)
    return invalid('Give each entry in a section a distinct name.');
  return {name:text(input.name,120,'a source name'),revision:text(input.revision,120,'a revision'),
    notes:input.notes===''?'':text(input.notes,1500,'availability notes'),entries};
}

/** The only public strings in an idea are separately authored and confirmed by the owner.
 * Even the proposed question can include private terms. Never spread an idea into draft input. */
export function changeIdeas(d:GrowthDesk,p:GrowthProfile,now:number,x:GrowthIdeaChange) {
  if(!x||typeof x.kind!=='string') return invalid('Choose an idea action.');
  if(x.kind==='import') {
    fields(x,['kind','library']);
    const next=readLibrary(x.library);
    const after=new Map(next.entries.map(e=>[identity(e),e.detail]));
    for(const idea of d.ideas??[]) {
      if(idea.source!==next.name || next.notes!==d.library?.notes ||
        idea.entries.some(e=>after.get(identity(e))!==e.detail)) idea.stale=true;
    }
    d.library=next;
    return;
  }
  const library=d.library;
  if(!library) return invalid('Import a source first.');
  if(x.kind==='idea') {
    fields(x,['kind','indexes','question','audience','article']);
    if(!Array.isArray(x.indexes)||!x.indexes.length||x.indexes.length>8) return invalid('Combine one to eight entries.');
    const entries=[...new Set(x.indexes)].map(i=>library.entries[integer(i,0,library.entries.length-1,'an entry')]!);
    const question=text(x.question,180,'a reader question'), audience=text(x.audience,300,'an audience');
    const ideas=d.ideas??=[];
    if(ideas.length>=200 || ideas.some(i=>i.question===question && i.audience===audience))
      return invalid('Choose a new question and audience. Keep up to 200 ideas.');
    ideas.unshift({id:randomUUID(),entries,question,audience,source:library.name,revision:library.revision,
      ...(x.article!==undefined && {article:link(x.article)})});
    return;
  }
  const idea=d.ideas?.find(i=>i.id===x.id);
  if(!idea) return invalid('Choose a saved idea.');
  if(x.kind==='verify') {
    fields(x,['kind','id','title','fact']);
    fields(x.fact,['fact','url']);
    for(const w of d.work) if(w.idea===idea.id && w.route) w.invalidated=true;
    idea.entries=idea.entries.map(old=>library.entries.find(e=>identity(e)===identity(old)) ??
      invalid('This entry was removed. Choose current entries for a new idea.'));
    idea.public={title:text(x.title,180,'a public title'),fact:{url:link(x.fact.url),fact:text(x.fact.fact,600,'a verified fact')}};
    idea.revision=library.revision;
    idea.source=library.name;
    delete idea.stale;
  } else if(x.kind==='keep_idea') {
    fields(x,['kind','id']);
    if(idea.stale || d.work.some(w=>w.idea===idea.id)) return invalid('Check the claim or open the existing choice.');
    if(capacity(d,p,now).used>=p.review!.capacity) return invalid('This week is full. Release another choice first.');
    d.work.unshift({id:randomUUID(),cases:[],kept:now,idea:idea.id});
  } else invalid('Choose an idea action.');
}

export function ideaMatches(d:GrowthDesk & {groups:GrowthGroup[]},p:GrowthProfile,cases:GrowthCase[],reads:boolean) {
  const covered=new Set(d.ideas?.flatMap(i=>i.entries.map(identity)));
  const topics=words(p.topics.join(' '));
  const suggested=(d.library?.entries??[]).flatMap((e,i)=>!covered.has(identity(e)) &&
    [...words(e.name+' '+e.detail)].some(w=>topics.has(w))?[i]:[]).slice(0,5);
  const sources=cases.filter(c=>reads && !c.dismissed && !c.feedback && c.source!=='owner' &&
    !excluded(c,d) && growthSourceSelected(c,p)).map(c=>({c,terms:words(c.title+' '+c.excerpt)}));
  const matches=(d.ideas??[]).flatMap(idea=>{
    const question=words(idea.question+' '+idea.entries.map(e=>e.name).join(' '));
    const hits=sources.map(({c,terms})=>({id:c.id,terms:[...question].filter(w=>terms.has(w))}))
      .filter(hit=>hit.terms.length>=2 || hit.terms.some(w=>topics.has(w)));
    return hits.length?[{idea:idea.id,cases:hits.map(h=>h.id),terms:[...new Set(hits.flatMap(h=>h.terms))]}]:[];
  });
  const problems=reads?repeatedProblems(d,p,cases,matches):[];
  return {suggested,matches:matches.map(m=>({...m,terms:m.terms.slice(0,6)})),problems};
}
