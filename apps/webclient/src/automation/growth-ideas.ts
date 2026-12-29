import { growthIdeaCovered, growthResults, type GrowthDaily, type GrowthEntry, type GrowthLibrary, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { e, counted } from '@recued/ui-shared';
import { button } from './growth-setup.js';
import { external } from './growth-daily.js';

const key=(entry:GrowthEntry)=>JSON.stringify([entry.section,entry.name]);
/** Plain text only. No Markdown renderer, images, HTML, links or document instructions. */
export function readIdeaFile(name:string,revision:string,raw:string):GrowthLibrary {
  const path:string[]=[], entries:GrowthEntry[]=[], notes:string[]=[];
  let current:GrowthEntry|undefined;
  let fenced=false;
  for(const line of raw.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    if(/^\s*(?:`{3}|~{3})/.test(line)) { fenced=!fenced; current=undefined; continue; }
    if(fenced) continue;
    const heading=line.match(/^(#{1,6})\s+(.+)/);
    if(heading) {
      const i=heading[1]!.length-1;
      path.length=i;
      path[i]=heading[2]!.trim();
      current=undefined;
      continue;
    }
    const bullet=line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)/)?.[1]?.trim();
    if(bullet) {
      const parts=bullet.match(/^\*\*(.+?)\*\*\s*[-—–:]?\s*(.*)$/) ?? bullet.match(/^(.+?)(?:\s+[-—–]\s+|:\s+)(.+)$/);
      current={section:path.filter(Boolean).join(' / ')||'General',name:parts?.[1]??bullet,detail:parts?.[2]??''};
      entries.push(current);
    } else if(line.trim() && current && /^\s+/.test(line)) current.detail+=' '+line.trim();
    else if(line.trim() && path.at(-1)?.endsWith('?')) {
      if(current) current.detail+=' '+line.trim();
      else {
        current={section:path.slice(0,-1).filter(Boolean).join(' / ')||'Questions',name:path.at(-1)!,detail:line.trim()};
        entries.push(current);
      }
    } else if(!entries.length && line.trim() && !line.startsWith('[')) notes.push(line.trim());
  }
  if(!entries.length) throw new Error('Use Markdown bullets under headings or put each FAQ question in a heading ending in “?”.');
  return {name,revision,notes:notes.join('\n'),entries};
}

const sections=(doc:GrowthLibrary)=>[...new Set(doc.entries.map(x=>x.section))];
export function importPreview(doc:GrowthLibrary,d:GrowthDaily) {
  const old=new Map(d.library?.entries.map(x=>[key(x),x.detail]));
  const added=doc.entries.filter(x=>!old.has(key(x)));
  const changed=doc.entries.filter(x=>old.has(key(x)) && old.get(key(x))!==x.detail);
  const removed=d.library?.entries.filter(x=>!doc.entries.some(n=>key(n)===key(x)))??[];
  return `<section><h3>Private preview · ${e(doc.name)}</h3>
    <p>${counted(doc.entries.length,'entry','entries')} · ${added.length} added · ${changed.length} changed · ${removed.length} removed before selection</p>
    <p>Keep up to 500. This replaces the current list. Leaving a section out removes it. Stories stay saved and affected claims need review.</p>
    ${removed.length?'<details><summary>Removed entries</summary>'+removed.map(x=>'<p>'+e(x.name)+'</p>').join('')+'</details>':''}
    <label>Revision<input name="source-version" maxlength="120" value="${e(doc.revision)}"></label>
    <label>Availability and limits<textarea rows="3" name="source-notes" maxlength="1500">${e(doc.notes)}</textarea></label>
    ${sections(doc).map((s,i)=>`<div><label class="growth-toggle"><input type="checkbox" name="section" value="${i}" checked>${e(s)}</label>
      <details><summary>Review entries</summary>${doc.entries.filter(x=>x.section===s).map(x=>`<p><strong>${changed.includes(x)?'Changed · ':added.includes(x)?'New · ':''}${e(x.name)}</strong> ${e(x.detail)}</p>`).join('')}</details></div>`).join('')}
    <footer>${button('ideas','Cancel')}${button('import-ideas','Save selected sections',true)}</footer></section>`;
}
export function selectedSections(el:HTMLElement,doc:GrowthLibrary) {
  const selected=new Set([...el.querySelectorAll<HTMLInputElement>('[name=section]:checked')].map(x=>sections(doc)[Number(x.value)]));
  return {...doc,notes:el.querySelector<HTMLTextAreaElement>('[name=source-notes]')!.value.trim(),
    revision:el.querySelector<HTMLInputElement>('[name=source-version]')!.value.trim(),entries:doc.entries.filter(x=>selected.has(x.section))};
}

export const sourcePicker=()=>`<details><summary>Idea sources</summary>
  <p>Choose a Markdown feature list, service menu or FAQ. Select the sections to store privately. Recued won’t open any links or send this document to a model or search service.</p>
  <label>Markdown file · up to 512 KB<input name="idea-file" type="file" accept=".md,.markdown,.txt"></label>
  ${button('preview-ideas','Preview sections')}</details>`;

export function ideas(v:GrowthView,p:GrowthProfile) {
  const d=v.daily!, lib=d.library;
  if(!lib) return '<h3>Start with what you can show</h3>'+sourcePicker().replace('<details>','<details open>');
  const saved=d.ideas??[];
  const used=new Set(saved.flatMap(i=>i.entries.map(key)));
  const entry=(x:GrowthEntry,i:number)=>`<label class="growth-toggle"><input type="checkbox" name="entry" value="${i}">
    <span>${e(x.name)} · ${e(x.detail)}${used.has(key(x))?' · In an idea':''}</span></label>`;
  return `<section><h3>${e(lib.name)} · ${counted(lib.entries.length,'entry','entries')}</h3><small>${e(lib.revision)}</small>
    <p class="growth-pre">${e(lib.notes)}</p>${sourcePicker()}
    <p>Choose up to eight entries. Keep the question private. Add public wording separately when you’re ready to write.</p>
    ${d.suggested.length?'<strong>Unused entries matching your topics</strong>'+d.suggested.map(i=>entry(lib.entries[i]!,i)).join(''):''}
    ${sections(lib).map(s=>`<details><summary>${e(s)}</summary>${lib.entries.map((x,i)=>x.section===s&&!d.suggested.includes(i)?entry(x,i):'').join('')}</details>`).join('')}
    <label>Reader question<input name="question" maxlength="180" placeholder="How would someone use this?"></label>
    <label>Audience<input name="idea-audience" maxlength="300" value="${e(p.audience)}"></label>
    <label>Existing story · optional<input type="url" name="story" maxlength="500"></label>
    ${button('new-idea','Save idea',true)}
  </section>
  ${saved.length?`<h3>Your ideas · ${saved.length}</h3><div class="growth-columns"><label>Filter audience<input name="filter-ideas" type="search"></label>
    <label>Coverage<select name="coverage"><option value="">All</option><option>Unused</option><option>In progress</option><option>Covered</option></select></label></div>`:''}
  ${saved.map(i=>{
    const match=d.matches.find(m=>m.idea===i.id);
    const choices=d.work.filter(w=>w.idea===i.id);
    const work=choices[0];
    const canLink=!i.stale&&(!work||(!work.cases.length&&!work.route&&!work.closed));
    const state=growthIdeaCovered(d,i)?'Covered':work?'In progress':'Unused';
    return `<section data-idea="${e(i.id)}" tabindex="-1" data-audience="${e(i.audience)}" data-coverage="${state}">
      <small>${state} · ${e(i.audience)}</small><h3>${e(i.question)}</h3>
      <p>${e(i.source)} · ${e(i.revision)} · ${e(i.entries.map(x=>x.name).join(', '))}</p>
      ${i.article?external(i.article,'Existing story'):''}
      ${match?`<p>Possible matches · ${e(match.terms.join(', '))}</p>${match.cases.map(id=>{
        const attach=canLink&&d.groups.some(g=>g.cases.includes(id));
        return '<div class="growth-row">'+button('case/'+id,v.cases.find(c=>c.id===id)!.title)+
          (attach?button('connect-question/'+id+'/'+i.id,work?'Add question to kept idea':'Keep idea with question'):'')+'</div>';
      }).join('')}`:
        '<p>No audience evidence yet. Add a public search term in Setup to look for a venue.</p>'}
      ${i.stale?'<strong>Source changed. Check the current entries before reuse.</strong>':''}
      <details><summary>${i.public?'Review public claim':'Verify a claim'}</summary>
        ${i.entries.map(x=>`<p>Saved · ${e(x.detail)}<br>Current · ${e(lib.entries.find(n=>key(n)===key(x))?.detail??'Removed')}</p>`).join('')}
        <p>Check availability, prerequisites and limits against a current guide or working example. Use your own wording without names, quotes or private details. Put the shareable source link in Public proof.</p>
        <label>Public title<input name="public-title" maxlength="180" value="${e(i.public?.title??'')}"></label>
        <label>Public fact<textarea name="public-fact" maxlength="600">${e(i.public?.fact.fact??'')}</textarea></label>
        <label>Public proof<input name="public-proof" type="url" maxlength="500" value="${e(i.public?.fact.url??'')}"></label>
        ${button('verify/'+i.id,'I verified this claim')}</details>
      ${i.public&&!i.stale?button('story/'+i.id,'Plan a story or Short'):
        '<small>Verify a current claim to plan a story or Short.</small>'}
      ${choices.map(w=>{
        const rows=d.results?.filter(r=>r.work===w.id)??[];
        return '<div>'+button('work/'+w.id,'Open contribution'+(w.route?' · '+w.route.name:''))+
          rows.map(r=>'<p>'+e(r.metric??growthResults[r.kind])+' · '+e(r.date)+' '+(r.url?external(r.url,'Evidence'):'')+'</p>').join('')+'</div>';
      }).join('')}
      ${!work&&!i.stale?button('keep-idea/'+i.id,'Keep for planning',true):''}
    </section>`;
  }).join('')}`;
}
