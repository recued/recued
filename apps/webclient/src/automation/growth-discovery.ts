import {
  githubDiscussionUrl, growthChannels, growthPiles, growthSources,
  type GrowthCase, type GrowthDiscovery, type GrowthFindDetail, type GrowthIssue, type GrowthOpportunity, type GrowthView,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { external, feedbackLabel } from './growth-daily.js';
import { button, when } from './growth-setup.js';

const sources={...growthSources,discussions:'GitHub Discussions',owner:'Your links'};
const states={qualified:'Qualified',filtered:'Filtered out',seen:'Seen before',pending:'Awaiting check'};
const savedFinds=(v:GrowthView)=>[...v.cases,...v.daily?.aside??[],...v.daily?.archive??[]];
const latest=(v:GrowthView)=>v.history.find(run=>run.discovery?.items);
const sum=(n:number,label:string)=>n?`${n} ${label}`:'';
const hiddenCount=(report?:GrowthDiscovery)=>report?.items
  ? report.counts.reduce((n,r)=>n+r.found,0)-report.items.length : 0;

export function countsTable({counts}:GrowthDiscovery) {
  const headers=['Found','Filtered','Qualified','Kept'];
  return `<table class="growth-counts" aria-label="Search results by source">
    <thead><tr><th scope="col">Source</th>${headers.map(h=>'<th scope="col">'+h+'</th>').join('')}</tr></thead>
    <tbody>${counts.map(row=>{
      const unavailable=row.failed===row.requests;
      const info=unavailable?'Unavailable':[
        row.failed?`${row.failed} of ${row.requests} searches failed`:'',
        sum(row.seen,'seen before'),sum(row.pending,'awaiting a check'),
        sum(row.added,'added'),sum(row.aside,'set aside by AI'),
        sum(row.qualified-row.added-row.aside,'outside the review limit'),
      ].filter(Boolean).join(' · ');
      return `<tr><th scope="row">${e(sources[row.source])}</th>${[row.found,row.filtered,row.qualified,row.kept].map((value,i)=>
        `<td data-label="${headers[i]}">${unavailable?'—':value??'—'}</td>`).join('')}</tr>
        ${info?`<tr class="growth-count-note"><td colspan="5">${e(info)}</td></tr>`:''}`;
    }).join('')}</tbody></table>
    <details><summary>How the counts work</summary>
      <p>Found counts distinct links Recued could read across the searches. Each link counts under one source. Filtered includes blocks, muted words and failed rules. Previously seen links and pending checks count separately.</p>
      <p>Qualified counts new matches before AI sorting and the limit of five additions. Kept counts those still linked to contributions, including each member of a group. A dash means the count is unavailable.</p>
    </details>`;
}

export function sourceSummary(v:GrowthView,zone:string) {
  const run=latest(v);
  const saved=savedFinds(v).length;
  const hidden=hiddenCount(run?.discovery);
  if(!run?.discovery && !saved) return '';
  return `<section>${run?.discovery?`<div class="growth-between"><h3>Latest search</h3>
      <small>${e(when(run.at,zone))}</small></div>${countsTable(run.discovery)}`:''}
    ${hidden?`<small>${hidden} hidden by blocks or muted words.</small>`:''}
    ${run?.discovery?.items?.length||saved?`<div class="growth-row">${run?.discovery?.items?.length?button('finds/latest','Inspect results',true):''}
      ${saved?button('finds/saved','All saved finds · '+saved):''}</div>`:''}
  </section>`;
}

export function evidenceAtSearch(c:Pick<GrowthOpportunity,'engagement'> & {issue?:Pick<GrowthIssue,'state'|'updated'|'comments'>},zone:string) {
  const comments=c.issue?.comments;
  const metrics={...(comments!==undefined&&{comments}),...c.engagement};
  const facts=[
    c.issue?.state==='open'?'Open':c.issue?.state==='closed'?'Closed':'',
    ...Object.entries(metrics).map(([label,n])=>n+' '+(n!==1?label:label==='replies'?'reply':label.slice(0,-1))),
    c.issue?.updated?'Updated '+when(c.issue.updated,zone):'',
  ].filter(Boolean);
  return facts.length?'<small>At discovery · '+e(facts.join(' · '))+'</small>':'';
}

export function activity(c:GrowthCase,zone:string) {
  const rows=[...c.choices??[],...c.events.map(x=>({at:x.at,label:(x.channel?growthChannels[x.channel]+' · ':'')+x.note}))];
  if(!rows.length) return '';
  return `<section><h3>Case history</h3>${rows.sort((a,b)=>b.at-a.at)
    .map(x=>`<p>${e(when(x.at,zone))} · ${e(x.label)}</p>`).join('')}</section>`;
}

function list(v:GrowthView,saved:boolean) {
  const cases=savedFinds(v).sort((a,b)=>b.opened-a.opened);
  const kept=new Set(v.daily?.work.flatMap(w=>w.cases));
  const byId=new Map(cases.map(c=>[c.id,c]));
  const publicLinks=new Map(cases.filter(c=>c.source!=='owner').map(c=>[c.url,c]));
  const items:(GrowthCase|GrowthFindDetail)[]=saved?cases:latest(v)?.discovery?.items??[];
  return items.map(item=>{
    const report='status' in item?item:undefined;
    const c=item.id?byId.get(item.id):report?.status==='seen'?publicLinks.get(item.url):undefined;
    const source='feed'===item.source && 'feed' in item && item.feed && githubDiscussionUrl(item.url)?'discussions':item.source;
    const tags:string[]=report?[states[report.status]]:[];
    if(c) {
      if(kept.has(c.id)) tags.push(report?.status==='seen'?'Kept earlier':'Kept');
      if(c.feedback) tags.push(feedbackLabel(c.feedback));
      if(v.daily?.archive?.includes(c)) tags.push('Archived');
      else if(v.daily?.aside?.includes(c)) tags.push('Set aside');
      else if(c.dismissed) tags.push('Dismissed');
      else if(!tags.length) tags.push(c.events.length?'Reviewed':'In review');
      else if(report?.status==='qualified' && tags.length===1) tags.push('Added to review');
    }
    if(report?.status==='qualified' && !report.id) tags.push('Outside the review limit');
    const reasons=report?report.reasons:[...item.reasons,...c?.checks??[]];
    const text=[item.title,item.excerpt,item.url,...reasons,report?.why,c?.sorted?.why,...tags].join(' ').toLowerCase();
    return {item,source,tags,text,reasons,why:report?.why,c};
  });
}

function detail(row:ReturnType<typeof list>[number],v:GrowthView,zone:string) {
  const {item,c,source,tags,why,reasons}=row;
  const date=item.published;
  const action=c && v.cases.includes(c)?button('case/'+c.id,'Review find'):
    c && v.daily?.aside?.includes(c)?button('bring-back/'+c.id,'Bring back'):'';
  return `<details class="growth-find"><summary><small>${e(sources[source])} · ${e(tags.join(' · '))}</small>
      <b>${e(item.title)}</b>${evidenceAtSearch(item,zone)}</summary>
    ${why?`<strong>${e(why)}</strong>`:''}
    <p>${external(item.url,new URL(item.url).hostname)}${date?' · '+e(when(date,zone)):''}</p>
    ${item.excerpt?`<p class="growth-pre">${e(item.excerpt)}</p>`:''}
    ${reasons.length?`<ul>${reasons.map(r=>'<li>'+e(r)+'</li>').join('')}</ul>`:''}
    ${c?.sorted?`<p>AI suggestion · ${e(growthPiles[c.sorted.pile])} · ${e(c.sorted.why)}</p>`:''}
    ${c?activity(c,zone):''}${action}
  </details>`;
}

export function inspect(v:GrowthView,zone:string,saved:boolean) {
  const run=latest(v);
  const hidden=hiddenCount(run?.discovery);
  return `<section data-inspect><div class="growth-between"><h3>${saved?'All saved finds':'Latest search'}</h3>
    ${saved&&run?.discovery?.items?.length?button('finds/latest','Inspect results'):
      !saved&&savedFinds(v).length?button('finds/saved','All saved finds'):''}</div>
    ${saved?'<p>Includes your own links, earlier decisions, archived finds and anything set aside.</p>':
      `<p>${run?e(when(run.at,zone))+' · ':''}The next search replaces this list. ${hidden?hidden+' hidden by blocks or muted words.':''}</p>`}
    <div class="growth-columns"><label>Source<select name="find-source"><option value="">All sources</option></select></label>
      <label>Status<select name="find-state"><option value="">All statuses</option></select></label></div>
    <label>Search finds<input type="search" name="find-text" placeholder="Words, site or rule"></label>
    <small aria-live="polite" data-find-count></small>
  </section><div data-find-list></div><button type="button" data-find-more>Show more</button>`;
}

/** Filters operate only on the paired owner's existing response. Render at most 20 more rows per click. */
export function bindFinds(content:HTMLElement,v:GrowthView,zone:string,saved:boolean) {
  const rows=list(v,saved);
  const source=content.querySelector<HTMLSelectElement>('[name=find-source]')!;
  const state=content.querySelector<HTMLSelectElement>('[name=find-state]')!;
  const query=content.querySelector<HTMLInputElement>('[name=find-text]')!;
  const more=content.querySelector<HTMLButtonElement>('[data-find-more]')!;
  const target=content.querySelector<HTMLElement>('[data-find-list]')!;
  for(const key of new Set(rows.map(r=>r.source))) source.add(new Option(sources[key],key));
  for(const tag of new Set(rows.flatMap(r=>r.tags))) state.add(new Option(tag,tag));
  let matches=rows,shown=0;
  function page() {
    const next=matches.slice(shown,shown+20);
    const prior=target.lastElementChild;
    target.insertAdjacentHTML('beforeend',next.map(r=>detail(r,v,zone)).join(''));
    shown+=next.length;
    more.hidden=shown===matches.length;
    content.querySelector<HTMLElement>('[data-find-count]')!.textContent=matches.length?
      `Showing ${shown} of ${matches.length}${matches.length===1?' find':' finds'}`:'No matching finds. Try another source, status or word.';
    prior?.nextElementSibling?.querySelector('summary')?.focus();
  }
  more.addEventListener('click',page);
  content.querySelector('[data-inspect]')!.addEventListener('input',()=>{
    const text=query.value.trim().toLowerCase();
    matches=rows.filter(row=>(!source.value||source.value===row.source) && (!state.value||row.tags.includes(state.value)) && row.text.includes(text));
    shown=0;
    target.replaceChildren();
    page();
  });
  page();
}
