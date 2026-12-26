import { growthChannels, type GrowthDestination, type GrowthProfile, type GrowthView, type GrowthWork } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { button, when } from './growth-setup.js';
import { recorded } from './growth-results.js';
import { covers, external } from './growth-daily.js';

const proofs=(v:GrowthView,w:GrowthWork)=>{
  const approved=v.daily?.ideas?.find(i=>i.id===w.idea && !i.stale)?.public;
  return w.idea ? approved?[approved.fact]:[] : v.profile!.evidence;
};
export function readDestination(v:GrowthView,w:GrowthWork,value:(name:string)=>string):GrowthDestination {
  return {name:value('venue'),url:value('venue-url'),audience:value('venue-audience'),
    channel:value('channel') as GrowthDestination['channel'],format:value('format') as GrowthDestination['format'],
    policy:value('policy') as GrowthDestination['policy'],rules:value('rules'),step:value('step'),
    proof:proofs(v,w)[Number(value('proof'))]!,...(value('asset')&&{asset:value('asset')})};
}
const opt=(key:string,label:string,selected?:string)=>`<option value="${e(key)}"${key===selected?' selected':''}>${e(label)}</option>`;
export function contribution(v:GrowthView,w:GrowthWork,p:GrowthProfile) {
  const d=v.daily!,r=w.route,draft=w.draft;
  const idea=d.ideas?.find(i=>i.id===w.idea);
  const sources=w.cases.map(id=>(v.cases.find(c=>c.id===id)??d.archive?.find(c=>c.id===id))!);
  const hold=d.holds[w.id];
  const facts=proofs(v,w);
  const locked=!!hold || !!w.closed;
  const steps=p.review?.steps??[];
  const ready=steps.every((_,i)=>w.completedSteps?.includes(i));
  return `<section><small>Kept · ${e(when(w.kept,p.zone))}</small>
    <h3>${e(idea?.question??sources[0]!.title)}</h3>
    ${sources.map(c=>external(c.url,c.title)+(v.cases.includes(c)?button('case/'+c.id,'Review source'):'')).join('')}
    ${idea?button('ideas/'+idea.id,'Check idea and proof'):''}
    ${r?`<h4>${external(r.url,r.name)} · ${e(growthChannels[r.channel])}</h4>
      <p>${e(r.audience)} · ${e(r.step)}</p>
      <p>Rules checked ${e(when(w.checked!,p.zone))} · ${e(r.rules)}</p>
      ${r.asset?external(r.asset,'Existing example'):''}
      <p>Proof · ${external(r.proof.url,r.proof.fact)}</p>`:''}
    ${hold?'<strong>'+e(hold)+'</strong>':''}
    ${w.due?'<p>Follow up · '+e(when(w.due,p.zone))+'</p>':''}
    </section>
    ${facts.length&&!w.closed?`<details${!r?' open':''}><summary>${r?'Review or add another destination':'Choose a destination'}</summary>
      <p>Check the rules first. Use a public name, audience and next step. A private invitation note stays here.</p>
      <div class="growth-columns">
      <label>Destination name<input name="venue" maxlength="120" value="${e(r?.name??'')}"></label>
      <label>Destination link<input name="venue-url" type="url" maxlength="500" value="${e(r?.url??sources[0]?.url??p.website)}"></label>
      <label>Destination audience<input name="venue-audience" maxlength="300" value="${e(r?.audience??p.audience)}"></label>
      <label>Contribution<select name="channel">${p.channels.map(k=>opt(k,growthChannels[k],r?.channel??'article')).join('')}</select></label>
      <label>Format<select name="format">${opt('text','Written piece',r?.format)}${opt('demo','Demo outline',r?.format)}${opt('checklist','Checklist',r?.format)}</select></label>
      <label>Writing rules<select name="policy">${opt('','Check guidelines')}${opt('human','Human writing only')}${opt('assisted','I confirmed assisted writing is allowed')}</select></label></div>
      <label>Guidelines link or invitation note<input name="rules" maxlength="500" value="${e(r?.rules??'')}"></label>
      <label>Verified proof<select name="proof">${facts.map((f,i)=>opt(String(i),f.fact,r?.proof.url===f.url&&r.proof.fact===f.fact?String(i):undefined)).join('')}</select></label>
      <label>Existing public example · optional<input name="asset" maxlength="500" type="url" value="${e(r?.asset??idea?.article??'')}"></label>
      <label>What should the reader do next?<input name="step" maxlength="200" value="${e(r?.step??'')}"></label>
      <div class="growth-row">${!d.results?.some(r=>r.work===w.id)?button('destination','Confirm destination',true):''}
        ${r?button('additional','Keep another destination'):''}</div>
      </details>`:!facts.length?'<p>Verify a current fact in Ideas first.</p>':''}
    ${draft?`<section><h3>Private draft · ${e(draft.author)}</h3>
      ${draft.outline?'<ol>'+draft.outline.map(t=>'<li>'+e(t)+'</li>').join('')+'</ol>':''}
      <label>Draft title<input name="draft-title" maxlength="240" value="${e(draft.title)}"${locked?' readonly':''}></label>
      <label>Draft text<textarea name="draft-text" rows="11" maxlength="10000"${locked?' readonly':''}>${e(draft.text)}</textarea></label>
      ${!locked&&steps.length?`<div class="growth-note"><h4>Draft review steps</h4>
        ${steps.map((step,i)=>`<div class="growth-between"><span>${e(step)}</span>${button('step/'+i,w.completedSteps?.includes(i)?'Undo check':'Mark done')}</div>`).join('')}
        ${ready?'':'<small>Complete all steps to review the handoff.</small>'}</div>`:''}
      ${locked?'':`<div class="growth-row">${button('edit-work','Save edits')}${ready?button('handoff','Review next step',true):''}
        ${p.model!=='off'&&draft.author==='template'?button('prepare','Try AI draft'):''}</div>`}</section>`:
      !locked?button('prepare','Prepare private draft',true):''}
    ${w.route?recorded(d,w):''}
    ${!w.closed?`<div class="growth-row">${button('remind-work','Remind me in 3 days')}${w.due?button('review-work','Clear reminder'):''}
      ${button('close-work','Close contribution')}${r?button('block-work','Do not contact · '+covers(r.url)):''}</div>`:''}`;
}
