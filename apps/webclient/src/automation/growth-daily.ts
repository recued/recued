import { growthContactBlocked, growthFollowLimit, growthGoals, growthPiles, growthRejections, growthSite, quoteLimit, type GrowthCase, type GrowthDaily, type GrowthProfile, type GrowthView } from '@recued/contracts';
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
function pass(c:GrowthCase,v:GrowthView) {
  if(!v.can_criteria) return button('wrong/'+c.id,growthRejections.audience);
  const reject='reject/'+c.id+'/';
  return button(reject+'audience',growthRejections.audience)+
    `<details><summary>Other reasons to pass</summary><div class="growth-row">
      ${Object.entries(growthRejections).filter(([reason])=>reason!=='audience').map(([reason,label])=>button(reject+reason,label)).join('')}
    </div></details>`;
}
export const feedbackLabel = (f:NonNullable<GrowthCase['feedback']>) =>
  f.kind==='covered'?'Already covered':growthRejections[f.reason??'audience'];

function suggestions(d:GrowthDaily) {
  if(!d.suggestions?.length) return '';
  return `<section>
    <h3>Search changes to consider</h3>
    <p>Each change was tried on its own against saved public finds. Missing details can rule a find out.</p>
    ${d.suggestions.map(s=>`<div class="growth-note">
      <strong>${e(s.message)}</strong>
      <p>${s.kept} would pass · ${s.excluded} would be filtered out · ${s.keptExcluded} of those ${s.keptExcluded===1?'was':'were'} kept by you.</p>
    </div>`).join('')}
    <p>Your settings and saved work stay as they are. To make a change, open Discovery criteria in Setup.</p>
    <div class="growth-row">${button('setup','Review in Setup')}</div>
  </section>`;
}

export function decisions(c:GrowthCase,v:GrowthView) {
  const d=v.daily!;
  const linked=d.work.filter(w=>w.cases.includes(c.id));
  const kept=!!linked.length;
  const group=d.groups.find(g=>g.cases.includes(c.id));
  return `<section><h3>Your choice</h3>
    ${kept?linked.map(w=>button('work/'+w.id,w.route?.name??'Open contribution')).join(''):c.feedback?
      `<p>${e(feedbackLabel(c.feedback))} ${c.feedback.article?external(c.feedback.article,'Existing page'):''}</p>${button('undo/'+c.id,'Undo feedback')}`:
      `<div class="growth-row">${button('keep/'+c.id,'Keep',true)}${pass(c,v)}
        ${c.separate?button('undo/'+c.id,'Allow grouping'):group && group.cases.length>1?button('split/'+c.id,'Split from group'):''}</div>
       <details><summary>Already covered</summary><label>Existing article · optional<input name="article" type="url" maxlength="500"></label>
       ${button('covered/'+c.id,'Mark covered')}</details>`}
    ${c.samePublisher&&!c.feedback?.reason?button('undo/'+c.id,'Count as a separate publisher'):''}
    ${linked.every(w=>w.closed)&&(!c.conversation||c.conversation.state==='resolved')&&!c.watching&&!c.updates.length&&!c.follow_up?button('archive/'+c.id,'Archive case'):''}
    ${growthContactBlocked(d,growthSite(c.url))?'<p>Contact blocked. Manage blocks in Setup.</p>':button('block/'+c.id,'Do not contact · '+covers(c.url))}
  </section>`;
}
export function sampleWords(c:GrowthCase) {
  const words=c.excerpt||c.title;
  if(words.length<=quoteLimit) return words;
  const start=words.slice(0,quoteLimit).replace(/[\uD800-\uDBFF]$/u,'');
  return start.replace(/\s+\S*$/u,'')||start;
}
function recurring(d:GrowthDaily,get:(id:string)=>GrowthCase,zone:string) {
  if(!d.problems?.length) return '';
  const source=(id:string)=>{
    const c=get(id);
    const words=sampleWords(c);
    const saved=d.researchView?.some(r=>r.id===id);
    return `<div>${external(c.url,c.title)}
      <small> · ${e(growthSite(c.url))} · ${c.published?'':'found '}${e(when(c.published??c.opened,zone))}</small>
      ${d.researchView && c.excerpt && c.excerpt!==c.title?`<p>“${e(words)}”${words.length<c.excerpt.length?'…':''}</p>`:''}
      <div class="growth-row">${button('case/'+id,'Review question')}
        ${d.researchView?button('research/'+id,saved?'Edit wording':'Save wording'):''}
        ${button('split/'+id,'Separate question')}</div></div>`;
  };
  return `<h3>Questions that keep coming up</h3>
    ${d.problems.map(g=>{
      const idea=d.ideas?.find(i=>i.id===g.idea);
      return `<section>
        <strong>${e(g.topic)} · ${g.cases.length} sources</strong>
        <p>These questions share ${e(g.terms.map(t=>'“'+t+'”').join(', '))}. Check that they describe the same problem.</p>
        ${g.cases.slice(0,3).map(source).join('')}
        ${g.cases.length>3?`<details><summary>More sources · ${g.cases.length-3}</summary>${g.cases.slice(3).map(source).join('')}</details>`:''}
        ${idea?button('ideas/'+idea.id,'Review tutorial idea · '+idea.question):''}
      </section>`;
    }).join('')}`;
}
export function daily(v:GrowthView,p:GrowthProfile,now:number,card:(c:GrowthCase)=>string) {
  const d=v.daily!, plan=p.review!;
  const get=(id:string)=>(v.cases.find(c=>c.id===id)??d.archive?.find(c=>c.id===id))!;
  const followUps=new Map(d.followView?.items.filter(i=>i.reply).map(i=>[i.work,i]));
  const pending=d.work.filter(w=>!w.closed && (followUps.get(w.id)?.due || (w.due && w.due<=now) || (w.route&&w.route.policy!=='human'&&d.holds[w.id]&&!d.results?.some(r=>r.work===w.id))));
  const open=d.work.filter(w=>!w.closed&&!pending.includes(w));
  const closed=d.work.filter(w=>w.closed);
  const contribution=(w:GrowthDaily['work'][number])=>{
    const title=w.idea?d.ideas!.find(i=>i.id===w.idea)!.question:get(w.cases[0]!).title;
    const follow=followUps.get(w.id);
    const link=follow?.open ? button('follow/'+w.id,follow.due?'Private follow-up due':'Private follow-up',follow.due)
      : follow && (d.follow?.length??0)<growthFollowLimit ? button('follow/'+w.id,'Add next exchange') : '';
    return `<section>
      <small>${w.closed?'Closed':w.due?'Follow up · '+e(when(w.due,p.zone)):w.draft?'Private draft':'Kept'}${w.route?' · '+e(w.route.name):''}</small>
      <strong>${e(title)}</strong>
      ${d.holds[w.id]?'<p>'+e(d.holds[w.id]!)+'</p>':''}
      <div class="growth-row">${button('work/'+w.id,'Open contribution',true)}${link}
        ${!w.closed&&!d.results?.some(r=>r.work===w.id)?button('release/'+w.id,'Release choice'):''}</div></section>`;
  };
  const focus=d.groups.filter(g=>g.shortlist);
  const research=d.groups.filter(g=>!g.shortlist);
  // A group can contain both AI-sorted finds and ones ranked only by local preferences.
  const localOnly=(c:GrowthCase)=>p.sort && p.criteria?.instructions && c.source!=='owner' && !c.sorted
    ? '<p>Ranked locally. AI has not checked your instructions.</p>' : '';
  const listed=(c:GrowthCase)=>card(c)+localOnly(c);
  const other=v.cases.filter(c=>!c.dismissed && !d.attention.includes(c.id) && !d.groups.some(g=>g.cases.includes(c.id)) && !d.work.some(w=>w.cases.includes(c.id)));
  const reviewed=(c:GrowthCase)=>c.feedback&&v.can_criteria?
    `<section><strong>${e(c.title)}</strong><p>${e(feedbackLabel(c.feedback))}</p>${localOnly(c)}
      <div class="growth-row">${button('case/'+c.id,'Review')}${button('undo/'+c.id,'Undo feedback')}</div></section>`:listed(c);
  const group=(g:GrowthDaily['groups'][number])=>{
    const c=get(g.cases[0]!);
    const fact=g.proof===undefined?undefined:p.evidence[g.proof];
    return `<section>
      <small>${e(p.audience)} · ${g.origins} source${g.origins===1?'':'s'} · ${e(when(c.published??c.opened,p.zone))}${c.published?'':' · found'}</small>
      <h4>${external(c.url,c.title)}</h4>${c.excerpt?'<p>'+e(c.excerpt)+'</p>':''}
      ${suggestion(c)?`<p>AI suggests · <strong>${e(suggestion(c))}</strong></p>`:localOnly(c)}
      <p>${e(g.reasons.join(' · '))}</p>
      ${fact?`<p>Possible proof · ${external(fact.url,fact.fact)}</p>`:''}
      ${(d.ideas??[]).filter(i=>d.matches.some(m=>m.idea===i.id&&m.cases.some(id=>g.cases.includes(id)))).map(i=>button('ideas/'+i.id,'Idea · '+i.question)).join('')}
      <strong>${e(g.step)}</strong>
      <div class="growth-row">${button('case/'+c.id,'Review',true)}${button('keep/'+c.id,'Keep')}${button('later/'+c.id,'Remind me')}${pass(c,v)}</div>
      ${g.cases.length>1?`<details><summary>Related sources · check for the same publisher</summary>${g.cases.slice(1).map(id=>listed(get(id))+(get(id).samePublisher?'':button('publisher/'+id+'/'+c.id,'Same publisher as first source'))).join('')}</details>`:''}
    </section>`;
  };
  return `<div class="growth-note"><strong>${e(plan.objective??growthGoals[plan.goal])} · ${d.used} / ${plan.capacity} this week</strong>
    ${d.progress?`<p>Weekly target · ${e(d.progress.label!)} · ${d.progress.count} / ${d.progress.target}</p>`:''}
    <small>Week of ${e(d.week)} · ${e(p.zone)} · ${counted(60-v.cases.filter(c=>!c.dismissed).length,'case space')} available</small>
    ${d.used>=plan.capacity?'<p>Scheduled searches wait until Monday. Release a choice to make space sooner.</p>':''}</div>
    ${d.researchView||d.standoutView||d.followView?`<div class="growth-row">
      ${d.researchView?button('research','Audience research'):''}
      ${d.standoutView?button('standout','Compare posts'):''}
      ${d.followView?button('follow','Private follow-ups · '+d.followView.due+' due'):''}</div>`:''}
    ${d.attention.length||pending.length?'<h3>Needs attention</h3>'+pending.map(contribution).join('')+d.attention.map(id=>listed(get(id))).join(''):''}
    ${open.length?'<h3>Kept</h3>'+open.map(contribution).join(''):''}
    ${closed.length?'<details><summary>Closed contributions</summary>'+closed.map(contribution).join('')+'</details>':''}
    ${focus.length?'<h3>Worth doing</h3>'+focus.map(group).join(''):''}
    ${recurring(d,get,p.zone)}
    ${research.length?`<details${!focus.length?' open':''}><summary>Research · ${research.length}</summary>${research.map(group).join('')}</details>`:''}
    ${v.can_criteria?suggestions(d):''}
    ${!d.groups.length && !v.history[0]?.issues.length && d.used<plan.capacity && v.can_read?
      '<p>No good match yet. Try a different topic in Setup or add a link.</p>':''}
    ${other.length?`<details><summary>Later, filtered and reviewed · ${other.length}</summary>${other.map(reviewed).join('')}</details>`:''}
    ${d.aside?.length?`<details><summary>Set aside by AI · ${d.aside.length}</summary>${d.aside.map(c=>`<section>
      ${external(c.url,c.title)}${c.sorted?.why?'<p>'+e(c.sorted.why)+'</p>':''}
      <div class="growth-row">${button('bring-back/'+c.id,'Bring back')}</div></section>`).join('')}</details>`:''}`;
}
