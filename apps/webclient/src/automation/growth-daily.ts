import { growthContactBlocked, growthGoals, growthPiles, growthSite, type GrowthCase, type GrowthDaily, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { e, counted } from '@recued/ui-shared';
import { button, when } from './growth-setup.js';

export const external = (url: string, label: string) =>
  `<a href="${e(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${e(label)} ↗</a>`;
/** What a contact block from this link covers. */
export const covers = (url:string) => {
  const site=growthSite(url);
  return site.startsWith('github.com/') ? 'this project' : site.includes('/') ? 'this show' : site;
};
/** What the AI suggests doing with a find. One the owner brought back carries no suggestion. */
export const suggestion = (c:GrowthCase) => c.sorted && c.sorted.pile!=='none'
  ? growthPiles[c.sorted.pile]+(c.sorted.why&&' · '+c.sorted.why) : '';
export function filters(d:GrowthDaily,cases:GrowthCase[]) {
  const name=(s:string)=>s.includes('/')&&!s.startsWith('github.com/')?[...cases,...d.archive??[]].find(c=>growthSite(c.url)===s)?.title??s:s;
  return `<details><summary>Filters and contact blocks · ${d.muted.length+d.blocked.length+(d.otherBlocks?.length??0)}</summary>
    <p>Hide suggestions containing a phrase. A contact block applies to the entire domain, or to one GitHub project or one show from Apple Podcasts, in all daily campaigns for this website. Undo a block in the campaign that set it.</p>
    <label>Word or phrase<input name="mute" maxlength="100"></label>${button('mute','Hide this phrase')}
    ${d.muted.map((s,i)=>`<div class="growth-between">${e(s)} ${button('unmute/'+i,'Remove filter')}</div>`).join('')}
    ${d.blocked.map((s,i)=>`<div class="growth-between">${e(name(s))} ${button('unblock/'+i,'Unblock')}</div>`).join('')}
    ${d.otherBlocks?.map(b=>`<p>${e(name(b.domain))} · Blocked in ${e(b.campaign)}</p>`).join('')??''}
  </details>`;
}
export function decisions(c:GrowthCase,v:GrowthView) {
  const d=v.daily!;
  const linked=d.work.filter(w=>w.cases.includes(c.id));
  const kept=!!linked.length;
  const group=d.groups.find(g=>g.cases.includes(c.id));
  return `<section><h3>Your choice</h3>
    ${kept?linked.map(w=>button('work/'+w.id,w.route?.name??'Open contribution')).join(''):c.feedback?
      `<p>${c.feedback.kind==='wrong'?'Wrong audience':'Already covered'} ${c.feedback.article?external(c.feedback.article,'Existing page'):''}</p>${button('undo/'+c.id,'Undo feedback')}`:
      `<div class="growth-row">${button('keep/'+c.id,'Keep',true)}${button('wrong/'+c.id,'Wrong audience')}
        ${c.separate?button('undo/'+c.id,'Allow grouping'):group && group.cases.length>1?button('split/'+c.id,'Split from group'):''}</div>
       <details><summary>Already covered</summary><label>Existing article · optional<input name="article" type="url" maxlength="500"></label>
       ${button('covered/'+c.id,'Mark covered')}</details>`}
    ${c.samePublisher?button('undo/'+c.id,'Count as a separate publisher'):''}
    ${linked.every(w=>w.closed)&&!c.watching&&!c.updates.length&&!c.follow_up?button('archive/'+c.id,'Archive case'):''}
    ${growthContactBlocked(d,growthSite(c.url))?'<p>Contact blocked. Manage blocks in Setup.</p>':button('block/'+c.id,'Do not contact · '+covers(c.url))}
  </section>`;
}
export function daily(v:GrowthView,p:GrowthProfile,now:number,card:(c:GrowthCase)=>string) {
  const d=v.daily!, plan=p.review!;
  const get=(id:string)=>(v.cases.find(c=>c.id===id)??d.archive?.find(c=>c.id===id))!;
  const pending=d.work.filter(w=>!w.closed && ((w.due && w.due<=now) || (w.route&&w.route.policy!=='human'&&d.holds[w.id]&&!d.results?.some(r=>r.work===w.id))));
  const open=d.work.filter(w=>!w.closed&&!pending.includes(w));
  const closed=d.work.filter(w=>w.closed);
  const contribution=(w:GrowthDaily['work'][number])=>{
    const title=w.idea?d.ideas!.find(i=>i.id===w.idea)!.question:get(w.cases[0]!).title;
    return `<section>
      <small>${w.closed?'Closed':w.due?'Follow up · '+e(when(w.due,p.zone)):w.draft?'Private draft':'Kept'}${w.route?' · '+e(w.route.name):''}</small>
      <strong>${e(title)}</strong>
      ${d.holds[w.id]?'<p>'+e(d.holds[w.id]!)+'</p>':''}
      <div class="growth-row">${button('work/'+w.id,'Open contribution',true)}${!w.closed&&!d.results?.some(r=>r.work===w.id)?button('release/'+w.id,'Release choice'):''}</div></section>`;
  };
  const focus=d.groups.filter(g=>g.shortlist);
  const research=d.groups.filter(g=>!g.shortlist);
  const other=v.cases.filter(c=>!c.dismissed && !d.attention.includes(c.id) && !d.groups.some(g=>g.cases.includes(c.id)) && !d.work.some(w=>w.cases.includes(c.id)));
  const group=(g:GrowthDaily['groups'][number])=>{
    const c=get(g.cases[0]!);
    const fact=g.proof===undefined?undefined:p.evidence[g.proof];
    return `<section>
      <small>${e(p.audience)} · ${g.origins} source${g.origins===1?'':'s'} · ${e(when(c.published??c.opened,p.zone))}${c.published?'':' · found'}</small>
      <h4>${external(c.url,c.title)}</h4>${c.excerpt?'<p>'+e(c.excerpt)+'</p>':''}
      ${suggestion(c)?`<p>AI suggests · <strong>${e(suggestion(c))}</strong></p>`:''}
      <p>${e(g.reasons.join(' · '))}</p>
      ${fact?`<p>Possible proof · ${external(fact.url,fact.fact)}</p>`:''}
      ${(d.ideas??[]).filter(i=>d.matches.some(m=>m.idea===i.id&&m.cases.some(id=>g.cases.includes(id)))).map(i=>button('ideas/'+i.id,'Idea · '+i.question)).join('')}
      <strong>${e(g.step)}</strong>
      <div class="growth-row">${button('case/'+c.id,'Review',true)}${button('keep/'+c.id,'Keep')}${button('later/'+c.id,'Remind me')}${button('wrong/'+c.id,'Wrong audience')}</div>
      ${g.cases.length>1?`<details><summary>Related sources · check for the same publisher</summary>${g.cases.slice(1).map(id=>card(get(id))+(get(id).samePublisher?'':button('publisher/'+id+'/'+c.id,'Same publisher as first source'))).join('')}</details>`:''}
    </section>`;
  };
  return `<div class="growth-note"><strong>${e(plan.objective??growthGoals[plan.goal])} · ${d.used} / ${plan.capacity} this week</strong>
    ${d.progress?`<p>Weekly target · ${e(d.progress.label!)} · ${d.progress.count} / ${d.progress.target}</p>`:''}
    <small>Week of ${e(d.week)} · ${e(p.zone)} · ${counted(60-v.cases.filter(c=>!c.dismissed).length,'case space')} available</small>
    ${d.used>=plan.capacity?'<p>Scheduled searches wait until Monday. Release a choice to make space sooner.</p>':''}</div>
    ${d.attention.length||pending.length?'<h3>Needs attention</h3>'+pending.map(contribution).join('')+d.attention.map(id=>card(get(id))).join(''):''}
    ${open.length?'<h3>Kept</h3>'+open.map(contribution).join(''):''}
    ${closed.length?'<details><summary>Closed contributions</summary>'+closed.map(contribution).join('')+'</details>':''}
    ${focus.length?'<h3>Worth doing</h3>'+focus.map(group).join(''):''}
    ${research.length?`<details${!focus.length?' open':''}><summary>Research · ${research.length}</summary>${research.map(group).join('')}</details>`:''}
    ${!d.groups.length && !v.history[0]?.issues.length && d.used<plan.capacity && v.can_read?
      '<p>No good match yet. Try a different topic in Setup or add a link.</p>':''}
    ${other.length?`<details><summary>Later, filtered and reviewed · ${other.length}</summary>${other.map(card).join('')}</details>`:''}
    ${d.aside?.length?`<details><summary>Set aside by AI · ${d.aside.length}</summary>${d.aside.map(c=>`<section>
      ${external(c.url,c.title)}${c.sorted?.why?'<p>'+e(c.sorted.why)+'</p>':''}
      <div class="growth-row">${button('bring-back/'+c.id,'Bring back')}</div></section>`).join('')}</details>`:''}`;
}
